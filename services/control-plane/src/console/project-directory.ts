/**
 * Identity slice 1 — what a machine reports, reconciled with Pantheon's records, and the generated directory file
 * (design §6.2, §7.3; calls P4 and P7; TM-030, TM-034).
 *
 * `readMachineProjects` is the ONE place a scan meets the records. Everything the machine reported is
 * `trusted:false`: a folder is listed only when its path is exactly `<projectsBase>/<its own name>` and the console
 * mask leaves the path unchanged — anything else is counted into `dropped`, never shown — and a card decides nothing
 * by itself: a project is `ready` only when the card's Project ID is the ID of a record of THIS owner and machine
 * whose path is this folder. That is also where a creation that could not be confirmed heals (call P4): a `pending`
 * record whose folder shows its card is turned `ready`; one that is older than {@link PENDING_STALE_MS} and whose
 * folder shows no such card is removed, so the name is free again and the folder, if it was made, can be adopted.
 * The bound is far above the create script's 15 s budget, so a creation still in flight is never mistaken for a lost
 * one.
 *
 * The refresher renders `Projects.md` on the server from that reading, the old root's folders (until they are moved)
 * and the last session Pantheon saw in each project, and writes it with the write-directory command. Only a
 * `ready` project gives the file more than its name and path, and what it gives comes from Pantheon's RECORD — the
 * AI system, the identities (none in this slice: the record holds none yet) and the creation time — never from the
 * card, which every session in the project can rewrite. The one thing a card contributes is the purpose line
 * `cardPurposeLine` admits: at most 160 characters of free text, without the characters it knows a reader cannot
 * see. A folder whose card does not match is listed by name and path under "Not set up yet"; a folder of the old
 * root is listed by name and path only when every part of that path below the root is a listable name, and is
 * counted otherwise. A `Projects.md` that Pantheon did not write is never replaced: the refresh then ends `blocked`.
 * A refresh never throws and never fails the request that asked for it; its log lines name the machine and the
 * outcome, never a project or a path.
 */

import { SshConnectionError, type RemoteCommand, type RemoteCommandOptions, type RemoteCommandResult } from "../devmachine/connection.js";
import type { SshTarget } from "../devmachine/provisioning.js";
import type { ConnectableMachine, MachineLookup } from "../devmachine/terminal-gateway.js";
import { STDERR_LOGGER, writeLog, type PollerLogger } from "./poller.js";
import { machineAccountFor, type MachineAccount } from "./profile.js";
import { LAYOUT_FOLDERS, PROJECT_CARD_FILE, renderProjectsDirectory, type DirectoryEntry } from "./project-card.js";
import {
  FOREIGN_FILE_DETAIL,
  SCAN_PROJECTS_MAX_OUTPUT_BYTES,
  buildScanProjectsCommand,
  buildWriteDirectoryCommand,
  parseProjectScriptOutput,
  parseScanProjectsOutput,
  type ProjectScan
} from "./project-command.js";
import {
  LIST_PROJECTS_MAX_OUTPUT_BYTES,
  PROJECT_NAME_RE,
  admissiblePath,
  buildListProjectsCommand,
  parseListProjectsOutput,
  segmentsUnderRoot,
  type ProjectEntry
} from "./session-command.js";
import { MACHINE_KEY_RE, projectsRootFor, type ConsoleSettingsResult } from "./settings.js";
import type { SqliteConsoleStore } from "./store.js";

export type ProjectViewState = "ready" | "not_set_up" | "card_mismatch";

/** One folder of the new layout as the console shows it. */
export interface ProjectView {
  readonly name: string;
  readonly path: string;
  readonly state: ProjectViewState;
  /** The record's Project ID for a ready project; null otherwise (a card's own claim is never passed on). */
  readonly projectId: string | null;
  /** `Project.md` when there is none, and each layout folder that is absent — what Adopt would add. */
  readonly missing: readonly string[];
  /** The project key of a live session of this machine in the folder, or null. */
  readonly running: string | null;
}

export interface MachineProjects {
  readonly projects: readonly ProjectView[];
  /** Records the machine sent that are not shown: outside the grammar, outside the base, or altered by the mask. */
  readonly dropped: number;
  /** The scan, reduced to the folders that are shown. */
  readonly scan: ProjectScan;
}

export type MachineProjectsResult =
  | { readonly ok: true; readonly value: MachineProjects }
  /** `message` is first-party text: the machine's logical name and a fixed wording, never the error's own. */
  | { readonly ok: false; readonly error: "unreachable" | "list_failed"; readonly message: string };

export interface ProjectReadDeps {
  /** `runRemoteCommand` bound to key custody (the shape `ConsoleRoutesDeps.exec` has): every dial names its own budget. */
  readonly exec: (target: SshTarget, handle: string, command: RemoteCommand, opts: Required<RemoteCommandOptions>) => Promise<RemoteCommandResult>;
  readonly store: SqliteConsoleStore;
  readonly mask: (t: string) => string;
  /** The current time as an ISO string. */
  readonly now: () => string;
}

/** A `pending` record older than this whose folder shows no card of its own is a creation that never completed. */
export const PENDING_STALE_MS = 5 * 60 * 1000;
/** Per-scan budget: connect + `find` over `<root>/Claude` with the head of each card. */
const SCAN_EXEC: Required<RemoteCommandOptions> = { timeoutMs: 6000, maxOutputBytes: SCAN_PROJECTS_MAX_OUTPUT_BYTES };
/** The old root's list, as the new-session routes budget it. */
const OLD_LIST_EXEC: Required<RemoteCommandOptions> = { timeoutMs: 6000, maxOutputBytes: LIST_PROJECTS_MAX_OUTPUT_BYTES };
/** The directory file's write: one decode, one rename, one record. */
const WRITE_EXEC: Required<RemoteCommandOptions> = { timeoutMs: 8000, maxOutputBytes: 65536 };
/** A machine shell drawer's tmux session (`sh-<name>`): never a project's session. */
const SHELL_SESSION_PREFIX = "sh-";

/** First-party wording for a dial that threw (the tmux lister's rule): never the exception's text. */
export function unreachableWhy(err: unknown, what: string): string {
  const ssh = err instanceof SshConnectionError;
  return ssh && /timed out/.test(err.message) ? "timed out waiting for the machine" : ssh ? "SSH connection failed" : `could not run the ${what} over SSH`;
}

const isStale = (createdAt: string, now: string): boolean => Date.parse(now) - Date.parse(createdAt) > PENDING_STALE_MS;

/**
 * The account's projects on its machine: one scan (6 s, {@link SCAN_PROJECTS_MAX_OUTPUT_BYTES}), reconciled with the
 * owner's records there. A read that fails changes no record. Throws only for a defect: a root the command builder
 * refuses (the settings loader applied the same rule) or a store that cannot be read.
 */
export async function readMachineProjects(account: MachineAccount, deps: ProjectReadDeps): Promise<MachineProjectsResult> {
  const machine = account.conn.target.logicalName;
  const command = buildScanProjectsCommand(account.aiUsersRoot);
  let run: RemoteCommandResult;
  try {
    run = await deps.exec(account.conn.target, account.conn.handle, command, SCAN_EXEC);
  } catch (err) {
    return { ok: false, error: "unreachable", message: `${machine} unreachable — ${unreachableWhy(err, "listing")}` };
  }
  if (run.code !== 0) {
    return { ok: false, error: "list_failed", message: run.code === 2 ? `the AI_Users root on ${machine} is not a folder` : `listing projects on ${machine} failed (exit ${run.code})` };
  }
  const parsed = parseScanProjectsOutput(run.stdout);
  // The parser has no root: containment is decided here. Exactly one level below the base, as written — and a path
  // the console mask would alter is not shown either (ruling T11-8): it could only be shown under a masked name.
  const kept = parsed.projects.filter((p) => p.path === `${account.projectsBase}/${p.name}` && deps.mask(p.path) === p.path);

  const now = deps.now();
  const byPath = new Map(kept.map((p) => [p.path, p]));
  const readyIdByPath = new Map<string, string>();
  for (const record of deps.store.listProjects(account.user, machine)) {
    const seen = byPath.get(record.path);
    if (seen !== undefined && typeof seen.card === "object" && seen.card.projectId === record.projectId) {
      // Call P4: the machine shows the folder with the card of this record — a creation that could not be confirmed heals here.
      if (record.state === "pending") deps.store.markProjectReady(record.projectId, now);
      readyIdByPath.set(record.path, record.projectId);
    } else if (record.state === "pending" && isStale(record.createdAt, now)) {
      deps.store.deletePendingProject(record.projectId);
    }
  }

  const live = deps.store.listSessions(machine).filter((s) => s.endedAt === null && !s.tmuxSession.startsWith(SHELL_SESSION_PREFIX));
  const projects = kept.map((p): ProjectView => {
    const projectId = readyIdByPath.get(p.path) ?? null;
    return {
      name: p.name,
      path: p.path,
      state: projectId !== null ? "ready" : p.card === "absent" ? "not_set_up" : "card_mismatch",
      projectId,
      missing: [...(p.card === "absent" ? [PROJECT_CARD_FILE] : []), ...LAYOUT_FOLDERS.filter((folder) => p.folders[folder] === "absent")],
      running: live.find((s) => s.cwd === p.path)?.projectKey ?? null
    };
  });
  const dropped = parsed.dropped + (parsed.projects.length - kept.length);
  return { ok: true, value: { projects, dropped, scan: { projects: kept, dropped } } };
}

export type OldRootFolders = { readonly ok: true; readonly folders: readonly ProjectEntry[] } | { readonly ok: false };

/**
 * The folders under a machine's OLD projects root (not yet moved into the layout), through the one admissibility
 * rule the old list applies and the mask. Not ok when the dial throws or the listing exits non-zero.
 */
export async function readOldRootFolders(conn: ConnectableMachine, root: string, deps: Pick<ProjectReadDeps, "exec" | "mask">): Promise<OldRootFolders> {
  const command = buildListProjectsCommand(root);
  let run: RemoteCommandResult;
  try {
    run = await deps.exec(conn.target, conn.handle, command, OLD_LIST_EXEC);
  } catch {
    return { ok: false };
  }
  if (run.code !== 0) return { ok: false };
  return { ok: true, folders: parseListProjectsOutput(run.stdout).projects.filter((p) => admissiblePath(root, p.path) && deps.mask(p.path) === p.path) };
}

/** `blocked`: a `Projects.md` that Pantheon did not write (or a link of that name) stands in the file's place and was left as it is. */
export type DirectoryOutcome = "written" | "skipped" | "blocked" | "failed";

export interface DirectoryRefresher {
  /**
   * Rebuild and write one machine's `Projects.md`. Never throws. A call made while a run is under way for that
   * machine does not join it — that run scanned before the call and may not show what the caller just made — but
   * waits for ONE further run, which starts when the first has finished and is shared by every call that arrives
   * meanwhile.
   */
  refresh(machine: string): Promise<DirectoryOutcome>;
  /** Every machine of the profile, one after another. Never throws. */
  refreshAll(): Promise<void>;
}

/**
 * Built once per process. `refresh` answers `written`, `skipped` (no profile, no root for the machine, a machine that
 * may not be dialled, or a root that is not on the machine yet: this never makes the AI_Users folder), `blocked` (a
 * `Projects.md` Pantheon did not write is in the way) or `failed`, and writes one `console.directory_refresh` line
 * `{ machine, outcome }` — warn for `blocked` and `failed`, with the error's class when one was caught. An old root
 * that cannot be listed leaves its section out and adds one warn line.
 */
export function createDirectoryRefresher(
  deps: ProjectReadDeps & { readonly registry: MachineLookup; readonly settings: ConsoleSettingsResult; readonly log?: PollerLogger }
): DirectoryRefresher {
  const log = deps.log ?? STDERR_LOGGER;
  const inFlight = new Map<string, Promise<DirectoryOutcome>>();
  /** Per machine: the one run that waits for the run under way to finish. */
  const queued = new Map<string, Promise<DirectoryOutcome>>();

  async function run(machine: string): Promise<DirectoryOutcome> {
    const resolved = machineAccountFor(machine, { registry: deps.registry, settings: deps.settings });
    if (!resolved.ok) return "skipped";
    const account = resolved.account;
    const read = await readMachineProjects(account, deps);
    if (!read.ok) return "failed";
    // Read with the reconciliation, before any further dial: what a ready row says comes from these records.
    const records = new Map(deps.store.listProjects(account.user, machine).map((r) => [r.projectId, r]));

    const oldRoot = deps.settings.ok ? projectsRootFor(deps.settings.settings, machine) : undefined;
    let notMoved: readonly { readonly name: string; readonly path: string }[] = [];
    let notMovedLeftOut = 0;
    if (oldRoot !== undefined) {
      const old = await readOldRootFolders(account.conn, oldRoot, deps);
      if (old.ok) {
        // The old list goes two levels deep and holds a parent folder to no name rule (the page shows the last name
        // only). This file shows the whole path to other sessions, so every part below the root must be a listable
        // name; a folder that fails is counted, and no word of its path is written (TM-030).
        const listable = old.folders.filter((f) => segmentsUnderRoot(oldRoot, f.path)?.every((part) => PROJECT_NAME_RE.test(part)) === true);
        notMoved = listable.map((f) => ({ name: f.name, path: f.path }));
        notMovedLeftOut = old.folders.length - listable.length;
      } else writeLog(log, "warn", { event: "console.directory_old_list_failed", machine }, "console directory: the old projects root could not be listed");
    }

    // Every session Pantheon has seen there, not the newest 500 the list shows: an old project's last session counts.
    const lastSessionAt = deps.store.lastSessionByFolder(machine, SHELL_SESSION_PREFIX);
    const scanned = new Map(read.value.scan.projects.map((p) => [p.path, p]));
    const ready: DirectoryEntry[] = [];
    const notSetUp: { readonly name: string; readonly path: string }[] = [];
    for (const view of read.value.projects) {
      const recorded = view.state === "ready" && view.projectId !== null ? records.get(view.projectId) : undefined;
      if (recorded !== undefined) {
        ready.push({
          name: view.name,
          path: view.path,
          // From the record, never from the card: a session in the project can rewrite its card (TM-030). The
          // record holds no identity yet (slice 3 assigns them), so both columns read "none".
          aiSystem: recorded.aiSystem,
          primaryIdentity: null,
          subIdentities: [],
          createdAt: recorded.createdAt,
          lastSessionAt: lastSessionAt.get(view.path) ?? null,
          purpose: scanned.get(view.path)?.purpose ?? null
        });
      } else {
        // Not set up, or a card that does not match the record: the name and the path, never a word of its card.
        notSetUp.push({ name: view.name, path: view.path });
      }
    }

    const text = renderProjectsDirectory({ generatedAt: deps.now(), user: account.user, machine, ready, notSetUp, notMoved, notMovedLeftOut });
    const command = buildWriteDirectoryCommand(account.aiUsersRoot, Buffer.from(text, "utf8").toString("base64"));
    const result = await deps.exec(account.conn.target, account.conn.handle, command, WRITE_EXEC);
    const report = parseProjectScriptOutput(result.stdout, result.code);
    if (report.outcome === "written" || report.outcome === "skipped") return report.outcome;
    return report.outcome === "failed" && report.detail === FOREIGN_FILE_DETAIL ? "blocked" : "failed";
  }

  function refresh(machine: string): Promise<DirectoryOutcome> {
    // A name outside the machine-key shape is not a machine: it is not dialled and not written into a log line.
    if (!MACHINE_KEY_RE.test(machine)) {
      writeLog(log, "info", { event: "console.directory_refresh", outcome: "skipped", reason: "unexpected machine name" }, "console directory: skipped");
      return Promise.resolve("skipped");
    }
    // A run that is already waiting is shared — looked at FIRST: between the end of one run and the start of the one
    // waiting behind it nothing is in flight for a moment, and a call that started a run of its own there would put
    // two runs on the machine at once, both writing the one temporary file.
    const waiting = queued.get(machine);
    if (waiting !== undefined) return waiting;
    const running = inFlight.get(machine);
    if (running === undefined) return start(machine);
    // The run under way scanned before this call, so it may not show what the caller just made: one further run is
    // queued behind it, and every call that arrives meanwhile shares that one. (`running` never rejects.)
    const next = running.then(() => {
      queued.delete(machine);
      return start(machine);
    });
    queued.set(machine, next);
    return next;
  }

  /** One run for a machine that has none under way, with its one log line. Never rejects. */
  function start(machine: string): Promise<DirectoryOutcome> {
    const started = (async (): Promise<DirectoryOutcome> => {
      let outcome: DirectoryOutcome;
      let errName: string | undefined;
      try {
        outcome = await run(machine);
      } catch (err) {
        outcome = "failed";
        errName = err instanceof Error ? err.name : typeof err;
      }
      const level = outcome === "failed" || outcome === "blocked" ? "warn" : "info";
      writeLog(log, level, { event: "console.directory_refresh", machine, outcome, ...(errName !== undefined ? { errName } : {}) }, `console directory: ${outcome}`);
      return outcome;
    })().finally(() => {
      inFlight.delete(machine);
    });
    inFlight.set(machine, started);
    return started;
  }

  async function refreshAll(): Promise<void> {
    const profile = deps.settings.ok ? deps.settings.settings.profile : undefined;
    if (profile === undefined) return;
    for (const machine of Object.keys(profile.machines)) await refresh(machine);
  }

  return { refresh, refreshAll };
}
