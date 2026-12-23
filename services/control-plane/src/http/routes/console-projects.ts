/**
 * Identity slice 1 routes — projects in the AI_Users layout (design §7.3, §8, §9; TM-020, TM-034; ADR-0012),
 * registered by `registerConsoleRoutes` next to the new-session routes and sharing their guard, step-up,
 * machine-resolution and audit conventions:
 *
 *   GET  /console/api/machines/:name/ai-projects        → { user, root, base, projects: ProjectView[], dropped }
 *                                                         400 / 409 not_connectable / 409 no_profile /
 *                                                         409 no_ai_users_root / 502 unreachable | list_failed
 *   POST /console/api/machines/:name/ai-projects        → { name } (step-up): 200 { outcome, name, path, projectId,
 *                                                         message, directory } for every reported outcome;
 *                                                         400 bad_request / refused_name; 409 name_taken with
 *                                                         { existing: { name, place } } — `place` says where the
 *                                                         name is held: a listed folder of the layout, a folder
 *                                                         of the old root, or one of Pantheon's records alone
 *   POST /console/api/machines/:name/ai-projects/adopt  → { path } (step-up): the same answers, and 400 refused_root
 * All three: operator guard (app.ts), JSON, `Cache-Control: no-store`, no HEAD; a cross-site POST is refused by the
 * app rule before the handler runs. The list reads, so it needs the guard only; Create and Adopt sit behind the
 * passphrase window exactly as New Session does.
 *
 * Who and where come from ONE place, `machineAccountFor` (profile.ts): the name's shape, the registry's fail-closed
 * rule, the profile, the machine's AI_Users root. What the machine reports is `trusted:false` and is reconciled with
 * Pantheon's records by `readMachineProjects` (project-directory.ts) — the routes never read a scan themselves.
 *
 * Create, in order: step-up → account → body → the name (`assertNewProjectName`; a path the console mask would alter
 * is refused too, since the list would never show it) → the write-ahead `attempted` row (R6: before any dial) → the
 * machine's projects and, when it has one, the old root's folders (either read failing → `failed`, nothing created:
 * the name could not be checked, so fail closed) → the name check, by comparison key, over the layout's folders,
 * Pantheon's records and the old root's folders (call P3) → the `pending` record (call P4), written in the same
 * synchronous stretch as the check, so of two requests for one name exactly one reaches the machine — the store's
 * unique indexes are the backstop → the card → the create script, built and run once → its record → the record
 * turned `ready`, or removed when the script reported that it failed or never reached the machine, or kept `pending`
 * when the outcome could not be confirmed (the next listing heals it) → the `result` row → the directory file,
 * awaited, never failing the answer → the answer. Creating does not start a session (call P9).
 *
 * Adopt, in order: step-up → account → body → containment (the path must resolve to exactly `<base>/<name>`, else
 * `refused_root`; a name outside `PROJECT_NAME_RE`, a path outside the remote-directory rule or one the mask alters
 * is `refused_name`) → `attempted` → the `pending` record with origin `adopted` → the adopt script → as above. The
 * script decides everything about the folder itself (it must be a real folder without a `Project.md`): the route
 * sends no create command and no git runs. One case inserts nothing: the folder already has a `ready` record of this
 * owner — a project whose `Project.md` went missing from the working tree (it is untracked after an adoption, so a
 * branch switch or a clean-up removes it) and which the list therefore shows as not set up. Adopt then writes the
 * card again FOR THAT RECORD — its Project ID, its creation time — and the result row says `card_restored`. The
 * card is a view of the record (design §6.2), so nothing else changes.
 *
 * A record is never removed because its folder is not listed: a disk that is not mounted lists as empty too. A name
 * whose folder was removed or renamed outside Pantheon therefore stays taken, and the 409 says that a record holds
 * it (`place: "record"`); removing such a record is not a page action in this slice.
 *
 * Every audit row carries the profile's user as `owner`. A refusal writes its `attempted` row and its `refused_*`
 * result row and dials nothing. An audit row that cannot be written fails loud (500): nothing is dialled without its
 * write-ahead row. The `console.project` line carries `{ machine, action, outcome, correlationId, sessionIdHash }`,
 * the row's first-party `reason` and, for a caught error, its class and code — never the project's name, never its
 * path. Every message is first-party text; a script detail outside the command module's literals was already
 * withheld by its parser.
 */

import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { ProbeError } from "../../console/probe-command.js";
import { machineAccountFor, type MachineAccount } from "../../console/profile.js";
import { assertNewProjectName, projectNameKey, renderProjectCard } from "../../console/project-card.js";
import { buildAdoptProjectCommand, buildCreateProjectCommand, parseProjectScriptOutput } from "../../console/project-command.js";
import { readMachineProjects, readOldRootFolders, unreachableWhy, type DirectoryOutcome, type ProjectReadDeps, type ProjectView } from "../../console/project-directory.js";
import { PROJECT_NAME_RE, segmentsUnderRoot } from "../../console/session-command.js";
import { AI_SYSTEM_FOLDER, projectsRootFor } from "../../console/settings.js";
import { ProjectNameTakenError, type ProjectOrigin, type SubmitLogFields, type SubmitLogOutcome } from "../../console/store.js";
import { remoteCommandFailure, type RemoteCommand, type RemoteCommandOptions, type RemoteCommandResult } from "../../devmachine/connection.js";
import { remoteDirProblem } from "../../devmachine/tmux.js";
import { requireElevated, sessionIdHash } from "../auth/step-up.js";
import type { ConsoleRoutesDeps } from "./console.js";
import type { ConsoleRouteShared } from "./console-sessions.js";

/** Per-project budget, connect + the create or adopt script (a handful of `mkdir`s, one file, for create one commit); its one record fits 64 KiB. */
const PROJECT_EXEC: Required<RemoteCommandOptions> = { timeoutMs: 15000, maxOutputBytes: 65536 };

type ProjectAction = "create" | "adopt";
type ProjectOutcome = Extract<SubmitLogOutcome, "project_created" | "project_created_uncommitted" | "project_adopted" | "failed" | "unconfirmed">;
type RefusedOutcome = Extract<SubmitLogOutcome, "refused_name" | "refused_root" | "refused_name_taken">;

export interface AiProjectsPayload {
  readonly user: string;
  readonly root: string;
  readonly base: string;
  readonly projects: readonly ProjectView[];
  readonly dropped: number;
}

/** Create and Adopt answer 200 with this for every reported outcome: the outcome is the result, not a transport error. */
export interface ProjectOutcomeBody {
  readonly outcome: ProjectOutcome;
  readonly name: string;
  /** The server-resolved project folder under `<aiUsersRoot>/Claude`. */
  readonly path: string;
  /** Pantheon's Project ID while a record stands for the request (created, adopted, not yet confirmed, or a record that stood before it); null once it failed and left none. */
  readonly projectId: string | null;
  readonly message: string;
  /** What became of the directory file; `skipped` also when nothing reached the machine, so there was nothing to rewrite. */
  readonly directory: DirectoryOutcome;
}

export interface NameTakenBody {
  readonly error: "name_taken";
  /**
   * The project that holds the name, and where: `ai_users` — a folder the list of the new layout shows; `old_root` —
   * a folder still under the old root; `record` — one of Pantheon's records, found without a listed folder of that
   * name (a creation under way, or a folder that was removed or renamed outside Pantheon).
   */
  readonly existing: { readonly name: string; readonly place: "ai_users" | "old_root" | "record" };
}

const MSG_CREATED = "project created";
const MSG_CREATED_UNCOMMITTED = "project created — the first commit was not made; commit Project.md yourself";
const MSG_ADOPTED = "project adopted";
const MSG_CARD_RESTORED = "project adopted — Project.md was written again for the record Pantheon already had";
/** The result row's reason when Adopt wrote the card of a record that already stood. */
const REASON_CARD_RESTORED = "card_restored";
const MSG_UNCONFIRMED = "Could not confirm — check the folder on the machine, then list again";
const MSG_FOLDER_UNFINISHED = " — the folder was made but not finished; adopt it from the list";
const WHY_NOT_LISTED = "the machine's folders could not be listed, so the name could not be checked";
const WHY_PLAN_REFUSED = "the plan was refused";
/** A script detail in the words of the page. A detail without an entry is the parser's own first-party sentence and is shown as it is. */
const WHY: Readonly<Record<string, string>> = {
  "git not found": "git is not installed on the machine",
  "root not writable": "the AI_Users folder could not be made",
  "folder exists": "a folder with that name is already there",
  "mkdir failed": "the folder could not be made",
  "subfolders failed": "the project's folders could not be made",
  "card not written": "Project.md could not be written",
  "git init failed": "git init failed",
  "folder missing": "the folder is not there any more",
  "card exists": "a file named Project.md is already there",
  "name in use": "a file is in the way of one of the project's folders"
};
const failedMessage = (action: ProjectAction, why: string): string => `${action === "create" ? "Create" : "Adopt"} failed — ${why}`;

/** The string at `key` of a JSON object body; anything else — no body, an array, another type — is undefined. */
function stringField(body: unknown, key: "name" | "path"): string | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined;
  const value = (body as { readonly [k: string]: unknown })[key];
  return typeof value === "string" ? value : undefined;
}

/** The fields of a `console.project` line — and nothing else: never the name, never the path. */
interface ProjectLogLine {
  readonly machine: string;
  readonly action: ProjectAction;
  readonly outcome: ProjectOutcome | RefusedOutcome;
  readonly correlationId: string;
  /** The elevated operator session that asked, as `sessionIdHash` — never the id (the cookie secret). */
  readonly sessionIdHash: string;
  /** The row's first-party reason, masked as stored. */
  readonly reason?: string;
}

const SUCCESS: ReadonlySet<string> = new Set<ProjectOutcome>(["project_created", "project_created_uncommitted", "project_adopted"]);

/** What one dialled creation or adoption resolved to. */
interface ProjectReport {
  readonly outcome: ProjectOutcome;
  readonly message: string;
  readonly reason?: string;
  /** False when nothing reached the machine: there is then nothing new for the directory file. */
  readonly sent: boolean;
  /** The error when the dial threw: the log line names its class only. */
  readonly thrown?: unknown;
}

type ProjectAnswer =
  | { readonly status: 200; readonly body: ProjectOutcomeBody }
  | { readonly status: 409; readonly body: NameTakenBody };

export function registerConsoleProjectRoutes(app: FastifyInstance, deps: ConsoleRoutesDeps, shared: ConsoleRouteShared): void {
  const now = (): string => new Date().toISOString();
  const readDeps: ProjectReadDeps = { exec: deps.exec, store: deps.store, mask: deps.mask, now };
  const accountFor = (name: string): ReturnType<typeof machineAccountFor> => machineAccountFor(name, { registry: deps.registry, settings: deps.settings });
  const logProject = (level: "info" | "warn" | "error", fields: ProjectLogLine, msg: string, err?: unknown): void =>
    shared.logEvent(level, { event: "console.project", ...fields }, msg, err);

  // ---- The projects of the new layout (guarded; JSON; no-store; no HEAD; no step-up: nothing is typed) ----
  app.get<{ Params: { name: string } }>(
    "/console/api/machines/:name/ai-projects",
    { exposeHeadRoute: false },
    async (req, reply): Promise<AiProjectsPayload | { readonly error: string; readonly message?: string }> => {
      reply.header("Cache-Control", "no-store");
      const m = accountFor(req.params.name);
      if (!m.ok) {
        reply.code(m.status);
        return m.body;
      }
      const read = await readMachineProjects(m.account, readDeps);
      if (!read.ok) {
        reply.code(502);
        return { error: read.error, message: read.message };
      }
      return { user: m.account.user, root: m.account.aiUsersRoot, base: m.account.projectsBase, projects: read.value.projects, dropped: read.value.dropped };
    }
  );

  /** One audit row, or fail loud: nothing is dialled without its write-ahead row, and a dial that cannot be recorded is an error line. */
  function audit(row: Parameters<typeof deps.store.appendSubmitLog>[0], line: ProjectLogLine, msg: string): void {
    try {
      deps.store.appendSubmitLog(row);
    } catch (err) {
      logProject("error", line, msg, err);
      throw err;
    }
  }

  /**
   * The card, the script and its report — after the write-ahead row and the `pending` record. Never throws for a
   * value outside a builder's allow-list (`ProbeError`) or a dial that dies, so the result row always follows the
   * `attempted` row. A dial that threw is sorted by whether the script had been sent (ruling T11-18): before it
   * nothing ran (`failed`, the record removed); after it the folder may exist (`unconfirmed`, the record kept
   * `pending`). `record.standing` marks a record that was `ready` before this request (Adopt writing a lost card
   * again): the store's two transitions touch `pending` rows only, so such a record is neither removed nor changed
   * whatever the script reports.
   */
  async function runProject(
    action: ProjectAction,
    account: MachineAccount,
    record: { readonly projectId: string; readonly name: string; readonly createdAt: string; readonly standing: boolean }
  ): Promise<ProjectReport> {
    const machine = account.conn.target.logicalName;
    const { projectId, name } = record;
    const failed = (reason: string, why: string, sent: boolean, thrown?: unknown): ProjectReport => {
      deps.store.deletePendingProject(projectId);
      return { outcome: "failed", reason, message: failedMessage(action, why), sent, ...(thrown !== undefined ? { thrown } : {}) };
    };
    const unconfirmed = (reason: string, thrown?: unknown): ProjectReport => ({ outcome: "unconfirmed", reason, message: MSG_UNCONFIRMED, sent: true, ...(thrown !== undefined ? { thrown } : {}) });
    const cardB64 = Buffer.from(
      // The card shows the record: its Project ID and the time the record was made.
      renderProjectCard({ name, projectId, aiSystem: AI_SYSTEM_FOLDER, createdAt: record.createdAt, primaryIdentity: null, subIdentities: [] }),
      "utf8"
    ).toString("base64");
    let command: RemoteCommand;
    try {
      const plan = { aiUsersRoot: account.aiUsersRoot, name, cardB64 };
      command = action === "create" ? buildCreateProjectCommand(plan) : buildAdoptProjectCommand(plan);
    } catch (err) {
      if (err instanceof ProbeError) return failed("plan_refused", WHY_PLAN_REFUSED, false);
      throw err;
    }
    let run: RemoteCommandResult;
    try {
      run = await deps.exec(account.conn.target, account.conn.handle, command, PROJECT_EXEC);
    } catch (err) {
      const failure = remoteCommandFailure(err);
      if (failure.mayHaveRun) return unconfirmed(failure.reason, err);
      return failed(failure.reason, `${machine} unreachable — ${unreachableWhy(err, "script")}`, false, err);
    }
    const report = parseProjectScriptOutput(run.stdout, run.code);
    if (report.outcome === "failed") {
      const unfinished = action === "create" && report.folderMade ? MSG_FOLDER_UNFINISHED : "";
      return failed(report.detail, `${WHY[report.detail] ?? report.detail}${unfinished}`, true);
    }
    if (report.outcome === "created" && action === "create") {
      deps.store.markProjectReady(projectId, now());
      return report.committed ? { outcome: "project_created", message: MSG_CREATED, sent: true } : { outcome: "project_created_uncommitted", message: MSG_CREATED_UNCOMMITTED, sent: true };
    }
    if (report.outcome === "adopted" && action === "adopt") {
      deps.store.markProjectReady(projectId, now());
      return record.standing
        ? { outcome: "project_adopted", reason: REASON_CARD_RESTORED, message: MSG_CARD_RESTORED, sent: true }
        : { outcome: "project_adopted", message: MSG_ADOPTED, sent: true };
    }
    // No record, or the record of another script: what happened on the machine is not known. The record stays pending.
    return unconfirmed(report.outcome === "unconfirmed" ? report.detail : "unexpected_record");
  }

  /** A refusal: its `attempted` row and its result row, one warn line, nothing dialled. */
  function refuse(outcome: RefusedOutcome, line: Omit<ProjectLogLine, "outcome">, fields: Omit<SubmitLogFields, "at">): void {
    const refused: ProjectLogLine = { ...line, outcome };
    audit({ ...fields, at: now(), rowKind: "attempted" }, refused, "console project: audit write failed");
    audit({ ...fields, at: now(), rowKind: "result", outcome }, refused, "console project: audit write failed");
    logProject("warn", refused, `console project: ${outcome}`);
  }

  /** The 409 for a name one of the store's unique indexes refused: the record that holds it, when this owner has one. */
  function takenByRecord(account: MachineAccount, name: string, path: string): NameTakenBody {
    const key = projectNameKey(name);
    const holder = deps.store.listProjects(account.user, account.conn.target.logicalName).find((p) => p.nameKey === key || p.path === path);
    return { error: "name_taken", existing: { name: holder?.name ?? name, place: "record" } };
  }

  /**
   * One creation or adoption once the target passed its rules and its `attempted` row is written: the name check,
   * the `pending` record, the dial, the result row, the directory file. `nameCheck` is Create's comparison with what
   * is on the machine; it runs in the same synchronous stretch as the insert, so no other request's record can
   * appear between the two. An adoption of a folder that already has a `ready` record of this owner inserts nothing
   * and checks no name: the record stands and its card is written again (see the header).
   */
  async function recordAndRun(
    action: ProjectAction,
    account: MachineAccount,
    target: { readonly name: string; readonly path: string },
    origin: ProjectOrigin,
    line: Omit<ProjectLogLine, "outcome">,
    fields: Omit<SubmitLogFields, "at">,
    nameCheck: () => NameTakenBody | undefined
  ): Promise<ProjectAnswer> {
    const machine = account.conn.target.logicalName;
    const standing = action === "adopt" ? deps.store.listProjects(account.user, machine).find((p) => p.path === target.path && p.state === "ready") : undefined;
    const projectId = standing?.projectId ?? randomUUID();
    // One instant for the record and for the card that shows it.
    const createdAt = standing?.createdAt ?? now();
    let taken = standing !== undefined ? undefined : nameCheck();
    if (standing === undefined && taken === undefined) {
      try {
        deps.store.insertPendingProject({ projectId, owner: account.user, machine, aiSystem: AI_SYSTEM_FOLDER, name: target.name, nameKey: projectNameKey(target.name), path: target.path, origin, at: createdAt });
      } catch (err) {
        if (!(err instanceof ProjectNameTakenError)) throw err;
        taken = takenByRecord(account, target.name, target.path);
      }
    }
    if (taken !== undefined) {
      const refused: ProjectLogLine = { ...line, outcome: "refused_name_taken" };
      audit({ ...fields, at: now(), rowKind: "result", outcome: "refused_name_taken" }, refused, "console project: result row not written");
      logProject("warn", refused, "console project: refused_name_taken");
      return { status: 409, body: taken };
    }
    const report = await runProject(action, account, { projectId, name: target.name, createdAt, standing: standing !== undefined });
    const reason = report.reason !== undefined ? deps.mask(report.reason) : undefined;
    const done: ProjectLogLine = { ...line, outcome: report.outcome, ...(reason !== undefined ? { reason } : {}) };
    // The dial happened: a result row that cannot be written fails loud; the next listing shows whatever was made.
    audit({ ...fields, at: now(), rowKind: "result", outcome: report.outcome, ...(reason !== undefined ? { reason } : {}) }, done, "console project: result row not written");
    logProject(SUCCESS.has(report.outcome) ? "info" : "warn", done, `console project: ${report.outcome}`, report.thrown);
    // The directory file follows what is now on the machine; it never fails the answer (`refresh` does not throw).
    const directory = report.sent ? await deps.directory.refresh(machine) : "skipped";
    return {
      status: 200,
      // A failed request leaves no record of its own — but a record that stood before it still stands.
      body: { outcome: report.outcome, name: target.name, path: target.path, projectId: report.outcome === "failed" && standing === undefined ? null : projectId, message: report.message, directory }
    };
  }

  /**
   * Step-up, then the account: the two checks both POST routes start with. A denial is answered here (its status is
   * set on the reply, its body returned as `denied`); a step-up denial is one warn line — the action, the reason and
   * the request id, nothing else.
   */
  function elevatedAccount(
    action: ProjectAction,
    req: Parameters<typeof requireElevated>[0],
    machineName: string,
    reply: { code(status: number): unknown }
  ): { readonly account: MachineAccount; readonly operator: string } | { readonly denied: object } {
    if (shared.stepUpAuth === undefined) {
      reply.code(503);
      return { denied: { error: "step_up_unavailable" } };
    }
    const elevation = requireElevated(req, shared.stepUpAuth.sessions, deps.stepUp);
    if (!elevation.ok) {
      shared.logEvent("warn", { event: "console.project_denied", action, reason: elevation.reason, correlationId: req.id }, "console project: denied");
      reply.code(elevation.status);
      return { denied: { error: elevation.reason } };
    }
    const m = accountFor(machineName);
    if (!m.ok) {
      reply.code(m.status);
      return { denied: m.body };
    }
    return { account: m.account, operator: sessionIdHash(elevation.sessionId) };
  }

  // ---- New project (guarded; JSON only; step-up; no-store; no HEAD). Checks in order: step-up → account → body →
  // name → write-ahead → both lists → name check → record → build → exec → parse → record → result row → directory. ----
  app.post<{ Params: { name: string } }>("/console/api/machines/:name/ai-projects", { exposeHeadRoute: false, preValidation: shared.jsonOnly }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const who = elevatedAccount("create", req, req.params.name, reply);
    if ("denied" in who) return who.denied;
    const { account } = who;
    const requested = stringField(req.body, "name");
    if (requested === undefined) {
      reply.code(400);
      return { error: "bad_request" };
    }
    const machine = account.conn.target.logicalName;
    const line: Omit<ProjectLogLine, "outcome"> = { machine, action: "create", correlationId: req.id, sessionIdHash: who.operator };
    // One key per request, minted here — the body carries none and nothing replays.
    const fields: Omit<SubmitLogFields, "at"> = { idempotencyKey: randomUUID(), machine, owner: account.user };
    let name: string | undefined;
    try {
      name = assertNewProjectName(requested);
    } catch (err) {
      if (!(err instanceof ProbeError)) throw err;
    }
    // A path the console mask would alter is never listed, so a project made there could not be found again.
    if (name === undefined || deps.mask(`${account.projectsBase}/${name}`) !== `${account.projectsBase}/${name}`) {
      refuse("refused_name", line, fields);
      reply.code(400);
      return { error: "refused_name" };
    }
    const path = `${account.projectsBase}/${name}`;
    // Write-ahead (R6): the `attempted` row goes in before any dial — or nothing is dialled.
    audit({ ...fields, at: now(), rowKind: "attempted" }, { ...line, outcome: "failed" }, "console project: audit write failed");

    // The name is checked against what is on the machine: both readings must succeed, or nothing is created.
    const read = await readMachineProjects(account, readDeps);
    const oldRoot = deps.settings.ok ? projectsRootFor(deps.settings.settings, machine) : undefined;
    const old = read.ok && oldRoot !== undefined ? await readOldRootFolders(account.conn, oldRoot, readDeps) : undefined;
    if (!read.ok || (old !== undefined && !old.ok)) {
      const failed: ProjectLogLine = { ...line, outcome: "failed", reason: "scan_failed" };
      audit({ ...fields, at: now(), rowKind: "result", outcome: "failed", reason: "scan_failed" }, failed, "console project: result row not written");
      logProject("warn", failed, "console project: failed");
      const body: ProjectOutcomeBody = { outcome: "failed", name, path, projectId: null, message: failedMessage("create", WHY_NOT_LISTED), directory: "skipped" };
      return body;
    }
    const layout = read.value.projects;
    const oldFolders = old !== undefined && old.ok ? old.folders : [];
    const key = projectNameKey(name);
    const nameCheck = (): NameTakenBody | undefined => {
      const inLayout = layout.find((p) => projectNameKey(p.name) === key);
      if (inLayout !== undefined) return { error: "name_taken", existing: { name: inLayout.name, place: "ai_users" } };
      // Read now, not before the dials: a record another request wrote meanwhile holds the name too.
      // No listed folder has the name, so the record holds it alone: its folder is being made, or is not there.
      const recorded = deps.store.listProjects(account.user, machine).find((p) => p.nameKey === key);
      if (recorded !== undefined) return { error: "name_taken", existing: { name: recorded.name, place: "record" } };
      const inOldRoot = oldFolders.find((p) => projectNameKey(p.name) === key);
      return inOldRoot !== undefined ? { error: "name_taken", existing: { name: inOldRoot.name, place: "old_root" } } : undefined;
    };
    const answer = await recordAndRun("create", account, { name, path }, "created", line, fields, nameCheck);
    reply.code(answer.status);
    return answer.body;
  });

  // ---- Adopt a folder that is already in the base (guarded; JSON only; step-up; no-store; no HEAD). Checks in
  // order: step-up → account → body → containment and name → write-ahead → record → build → exec → parse → record →
  // result row → directory. ----
  app.post<{ Params: { name: string } }>("/console/api/machines/:name/ai-projects/adopt", { exposeHeadRoute: false, preValidation: shared.jsonOnly }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const who = elevatedAccount("adopt", req, req.params.name, reply);
    if ("denied" in who) return who.denied;
    const { account } = who;
    const requested = stringField(req.body, "path");
    if (requested === undefined) {
      reply.code(400);
      return { error: "bad_request" };
    }
    const machine = account.conn.target.logicalName;
    const line: Omit<ProjectLogLine, "outcome"> = { machine, action: "adopt", correlationId: req.id, sessionIdHash: who.operator };
    const fields: Omit<SubmitLogFields, "at"> = { idempotencyKey: randomUUID(), machine, owner: account.user };
    // Containment first: resolved lexically, the path must be exactly one level below the base — not the base, not a
    // sibling, not a folder of the old root, not two levels down. What was typed is used for nothing else.
    const segments = segmentsUnderRoot(account.projectsBase, requested);
    const name = segments !== undefined && segments.length === 1 ? segments[0] : undefined;
    if (name === undefined) {
      refuse("refused_root", line, fields);
      reply.code(400);
      return { error: "refused_root" };
    }
    const path = `${account.projectsBase}/${name}`;
    if (!PROJECT_NAME_RE.test(name) || remoteDirProblem(path) !== undefined || deps.mask(path) !== path) {
      refuse("refused_name", line, fields);
      reply.code(400);
      return { error: "refused_name" };
    }
    audit({ ...fields, at: now(), rowKind: "attempted" }, { ...line, outcome: "failed" }, "console project: audit write failed");
    const answer = await recordAndRun("adopt", account, { name, path }, "adopted", line, fields, () => undefined);
    reply.code(answer.status);
    return answer.body;
  });
}
