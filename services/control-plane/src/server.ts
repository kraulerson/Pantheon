/**
 * Control-plane server entrypoint (Task #16f). Composes the whole app into one runnable Fastify
 * instance and (when invoked directly) listens — so `npm start` serves the Config page, the harness
 * frame, and Claude-CLI terminal tabs.
 *
 * Config via env (see {@link configFromEnv}):
 *   ADMIN_API_TOKEN  (required)  — the admin bearer guard (API/headless)
 *   PANTHEON_OPERATOR_PASSWORD   (optional)    — enables #9 browser login (/login) + cookie auth
 *   PANTHEON_SECURE_COOKIES=true (behind HTTPS) — add Secure to the session cookie
 *   PANTHEON_DB      (./data/control-plane.db) — registry SQLite path (persistent)
 *   PANTHEON_KEY_DIR (~/.pantheon/keys)        — harness SSH key custody dir
 *   PANTHEON_SESSION_DB (= PANTHEON_DB)        — session-metadata SQLite path read by `sessions:read` keycards
 *   PETA_URL + PETA_ADMIN_TOKEN  (optional)    — Peta admin API for MCP-server registration
 *   PANTHEON_CONSOLE_SETTINGS (= console-settings.json beside PANTHEON_DB) — Maestro Console settings file
 *                                              (JSON, spec §7); an absent file means the defaults
 *   PORT (8088) / HOST (0.0.0.0)
 *
 * Terminal sessions connect key-only via the custodied harness key (TM-020/#14b); the key never
 * reaches the browser. The chat pre-processor (`/v1/chat/completions`) is a later wiring seam and is
 * intentionally not mounted here yet.
 */

import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./http/app.js";
import { StepUpWindow } from "./http/auth/step-up.js";
import { maskSecrets } from "./console/masking.js";
import { createConsolePoller, createProbeExec, type PollerLogger } from "./console/poller.js";
import { createDirectoryRefresher } from "./console/project-directory.js";
import { DEFAULT_CONSOLE_SETTINGS, loadConsoleSettings, projectsRootFor, type ConsoleSettingsResult } from "./console/settings.js";
import { SqliteConsoleStore } from "./console/store.js";
import { SqliteRegistry, seedDefaults } from "./registry/sqlite-repository.js";
import { RegistryService } from "./registry/service.js";
import { McpRegistrationService, type PetaServerAdmin } from "./registry/mcp-registration.js";
import { PetaAdminClient } from "./peta/index.js";
import { approvalSourcesFrom, type ApprovalSourceConfig } from "./approvals/sources.js";

/** `PANTHEON_CHAT_URL`: only an https origin (optionally a port, trailing slash) is accepted — anything else is ignored loudly. */
export function chatUrlFrom(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === "") return undefined;
  if (!/^https:\/\/[a-z0-9.-]+(:\d{1,5})?\/?$/i.test(raw)) {
    console.error(`PANTHEON_CHAT_URL ignored: expected https://host[:port]/ (got ${JSON.stringify(raw)})`);
    return undefined;
  }
  return raw.endsWith("/") ? raw : `${raw}/`;
}
import { registerTerminalRoute } from "./http/routes/terminal.js";
import { registerEnrollmentRoute } from "./http/routes/enrollment.js";
import { enrollMachine } from "./devmachine/enrollment.js";
import { ssh2EnrollmentPort } from "./devmachine/enrollment-ssh.js";
import { ChildProcessRunner, SshKeygenGenerator } from "./devmachine/index.js";
import { closeOnDevMachineChange, createConnectionPool } from "./devmachine/connection-pool.js";
import { KeycardService, SqliteKeycardStore } from "./keycard/index.js";
import { SqliteSessionStore } from "./session/sqlite-store.js";
import {
  FileKeyCustody,
  TerminalRegistry,
  connectTerminal,
  listTmuxSessions,
  createTmuxLister,
  defaultKeyDir,
  type RemoteCommand,
  type SshTarget
} from "./devmachine/index.js";

export interface ServerConfig {
  readonly adminToken: string;
  readonly dbPath: string;
  readonly keyDir: string;
  readonly peta?: { readonly url: string; readonly token: string };
  /** Extra approval stores (BUGS #42) — `PANTHEON_APPROVAL_SOURCES`. */
  readonly approvalSources?: readonly ApprovalSourceConfig[];
  /** Operator passphrase for #9 browser login (§7). When set, /login is enabled. */
  readonly operatorPassword?: string;
  /** Add `Secure` to the session cookie (set true behind HTTPS/your reverse proxy). */
  readonly secureCookies?: boolean;
  /** The chat page's address (https://host[:port]/) for the Chat tab on the admin site. */
  readonly chatUrl?: string;
  /** Custody handle of the shared harness keypair (PANTHEON_KEY_HANDLE, default "harness"). */
  readonly keyHandle: string;
  /** Session-metadata SQLite path for `sessions:read` keycards (PANTHEON_SESSION_DB; default = dbPath). */
  readonly sessionDbPath?: string;
  /** Maestro Console settings file (PANTHEON_CONSOLE_SETTINGS; default `console-settings.json` beside the DB). */
  readonly consoleSettingsPath?: string;
  /** Injected fetch for the Peta client (tests). */
  readonly fetchFn?: typeof fetch;
}

/** `console-settings.json` beside the registry DB — the documented default. */
const defaultConsoleSettingsPath = (dbPath: string): string => resolve(dirname(dbPath), "console-settings.json");

/** The settings loader's file port: an absent file means "the defaults"; any other I/O failure is thrown to the caller. */
function readTextIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

/**
 * Load the console settings file. A file that exists but cannot be read (EISDIR, EACCES, …) disables the console
 * module only, like a refused entry (ADR-0010; final review M2) — it must not stop the control-plane. Only the
 * error code is logged, never the error text.
 */
function readConsoleSettings(path: string, log: PollerLogger): ConsoleSettingsResult {
  let raw: string | undefined;
  try {
    raw = readTextIfPresent(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? "unknown";
    log.error({ event: "console.settings_unreadable", code, settingsPath: path }, "console settings file could not be read: console disabled");
    return { ok: false, entry: "(file)", message: "(file) could not be read" };
  }
  return loadConsoleSettings(path, () => raw);
}

/**
 * Structured stderr logger for the console wiring, pino-shaped (`{ level, time, ...bindings, ...fields, msg }`,
 * one JSON line per entry) so it satisfies the poller's `PollerLogger` port and `app.log.child(...)` can take
 * its place the day Fastify logging is switched on — today `buildApp` runs with `logger: false`, whose
 * `app.log` is a no-op that would swallow every entry.
 */
function stderrLogger(bindings: Readonly<Record<string, string>>): PollerLogger {
  const line =
    (level: "info" | "warn" | "error") =>
    (a: object | string, msg?: string): void => {
      const fields = typeof a === "string" ? { msg: a } : { ...a, ...(msg !== undefined ? { msg } : {}) };
      process.stderr.write(`${JSON.stringify({ level, time: new Date().toISOString(), ...bindings, ...fields })}\n`);
    };
  return { info: line("info"), warn: line("warn"), error: line("error") };
}

/** A PetaServerAdmin that fails clearly when Peta isn't configured (the Config page shows a banner). */
function unconfiguredPeta(): PetaServerAdmin {
  const fail = async (): Promise<never> => {
    throw new Error("Peta is not configured (set PETA_URL + PETA_ADMIN_TOKEN)");
  };
  return { createServer: fail, getServers: fail };
}

/** Build the fully-wired control-plane app (does NOT listen). */
export async function createServer(cfg: ServerConfig): Promise<FastifyInstance> {
  if (!cfg.adminToken) throw new Error("ADMIN_API_TOKEN is required");

  const repo = new SqliteRegistry(cfg.dbPath);
  seedDefaults(repo);
  const registry = new RegistryService(repo);

  // One Peta admin client serves BOTH the MCP-registration service and the approvals proxy
  // (§9 C.3 admin routes + the keycard door's `approvals:read`). Unconfigured → the MCP service
  // fails clearly and the approvals routes are simply not mounted (the door answers a labeled 503).
  const petaClient = cfg.peta ? new PetaAdminClient(cfg.peta.url, cfg.peta.token, cfg.fetchFn) : undefined;
  const petaAdmin: PetaServerAdmin = petaClient ?? unconfiguredPeta();
  const mcp = new McpRegistrationService(petaAdmin);

  // Key custody (ADR-0005/TM-020): every SSH use below resolves the harness key server-side by handle.
  const custody = new FileKeyCustody(cfg.keyDir);
  // Live tmux session list for the harness launch bar (M1 task 1) — a non-interactive capture over
  // the same key-only path the terminal uses, wrapped so concurrent page loads / a mashed Refresh
  // share one dial per machine, results are reused for a few seconds, and dials are capped.
  // BUGS #86: every non-interactive command shares ONE persistent connection per machine instead of logging in from
  // scratch. The registry closes a machine's connection whenever that machine is updated, re-provisioned or deleted.
  const sshPool = createConnectionPool({ custody, log: stderrLogger({ module: "ssh-pool" }) });
  closeOnDevMachineChange(registry, sshPool);
  const exec = (target: SshTarget, handle: string, command: RemoteCommand) => sshPool.run(target, handle, command);
  const tmux = createTmuxLister((target, handle) => listTmuxSessions(target, handle, exec));

  // Session keycards (M1 task 2, TP-3): hash-only store in the registry DB; session metadata for
  // `sessions:read` from the Facade's session table (same file unless PANTHEON_SESSION_DB says otherwise).
  const keycards = new KeycardService(new SqliteKeycardStore(cfg.dbPath));
  const sessionLedger = new SqliteSessionStore(cfg.sessionDbPath ?? cfg.dbPath);

  // Maestro Console (F1, ADR-0010): the settings file beside the DB (absent → defaults; a refused entry, or a file
  // that cannot be read — entry "(file)" — keeps the poller stopped and the page shows the entry — terminals,
  // approvals and the rest run on), additive tables in the harness DB, and a READ-ONLY poller over the same
  // custody-bound SSH path the terminal uses.
  const consoleLog = stderrLogger({ module: "console", correlationId: randomUUID() });
  const consoleSettingsPath = cfg.consoleSettingsPath ?? defaultConsoleSettingsPath(cfg.dbPath);
  const consoleSettings = readConsoleSettings(consoleSettingsPath, consoleLog);
  const consoleStore = new SqliteConsoleStore(cfg.dbPath);
  consoleLog.info({ event: "console.store_opened", dbPath: cfg.dbPath }, "console store opened");
  const consolePoller = createConsolePoller({
    registry,
    exec: createProbeExec({ custody }, (target, handle, command, _deps, opts) => sshPool.run(target, handle, command, opts)),
    store: consoleStore,
    settings: consoleSettings.ok ? consoleSettings.settings : DEFAULT_CONSOLE_SETTINGS,
    mask: maskSecrets,
    log: stderrLogger({ module: "console-poller" })
  });
  // Identity slice 1: the refresher of each machine's generated Projects.md, built once so overlapping refreshes of
  // one machine share a run. It dials through the same pooled, custody-bound path as every other console command.
  const consoleDirectory = createDirectoryRefresher({
    registry,
    settings: consoleSettings,
    exec: (target, handle, command, opts) => sshPool.run(target, handle, command, opts),
    store: consoleStore,
    mask: maskSecrets,
    now: () => new Date().toISOString(),
    log: stderrLogger({ module: "console-directory" })
  });

  const app = buildApp({
    adminToken: cfg.adminToken,
    registry,
    mcp,
    tmux,
    keycards,
    sessionLedger,
    ...(petaClient ? { peta: petaClient } : {}),
    approvalSources: (cfg.approvalSources ?? []).map((src) => {
      const client = new PetaAdminClient(src.url, src.token, cfg.fetchFn);
      return { label: src.label, reader: { listApprovals: (filter?: Parameters<PetaAdminClient["listApprovals"]>[0]) => client.listApprovals(filter) } };
    }),
    ...(cfg.operatorPassword ? { operatorPassword: cfg.operatorPassword } : {}),
    ...(cfg.secureCookies !== undefined ? { secureCookies: cfg.secureCookies } : {}),
    ...(cfg.chatUrl !== undefined ? { chatUrl: cfg.chatUrl } : {}),
    log: stderrLogger({ module: "http" }),
    console: {
      store: consoleStore,
      poller: consolePoller,
      settings: consoleSettings,
      // The expand route caps each dial to the card's own range, so the options are its to set.
      exec: (target, handle, command, opts) => sshPool.run(target, handle, command, opts),
      mask: maskSecrets,
      // F2 Task 3 (R4): ONE window per process, so every route that consults it sees the same elevation state.
      stepUp: new StepUpWindow(),
      log: stderrLogger({ module: "console-routes" }),
      directory: consoleDirectory
    }
  });
  consoleLog.info({ event: "console.routes_mounted", settingsPath: consoleSettingsPath, settingsOk: consoleSettings.ok }, "console routes mounted");

  // Console lifecycle: the poller starts only once the server listens (never under inject, so no test dials
  // anything) and only with accepted settings; on close it drains before the store closes, so a poll still in
  // flight never writes to a closed database.
  app.addHook("onClose", async () => {
    await consolePoller.stop();
    sshPool.closeAll();
    consoleStore.close();
  });
  app.addHook("onListen", async () => {
    if (!consoleSettings.ok) {
      consoleLog.warn(
        { event: "console.poller_not_started", entry: consoleSettings.entry, detail: consoleSettings.message, settingsPath: consoleSettingsPath },
        "console poller not started: the settings file was refused"
      );
      return;
    }
    consolePoller.start();
    consoleLog.info({ event: "console.poller_started", pollSeconds: consoleSettings.settings.pollSeconds, settingsPath: consoleSettingsPath }, "console poller started");
  });

  // Terminal modality (ADR-0005): key-only SSH brokered server-side from custody. `command` is the
  // (already allow-listed) tmux attach line when a tab targets a tmux session; otherwise a login shell.
  // Machine shells (F2 Task 7): `?shell=1` attaches the console drawer to `sh-<machine>` in that machine's
  // configured projects root — refused settings fall back to the defaults, where no machine has a root and the
  // socket says so — and the first creation per machine is audited in the console store (ruling P-2).
  const terminals = new TerminalRegistry();
  const connect = (target: SshTarget, handle: string, command?: RemoteCommand) =>
    connectTerminal(target, handle, { custody }, command === undefined ? {} : { command });
  const shellSettings = consoleSettings.ok ? consoleSettings.settings : DEFAULT_CONSOLE_SETTINGS;
  await registerTerminalRoute(app, {
    registry,
    terminals,
    connect,
    consoleStore,
    projectsRootFor: (logicalName) => projectsRootFor(shellSettings, logicalName),
    log: stderrLogger({ module: "terminal-route" })
  });

  // One-time enrollment from the Configuration page (ADR-0005): the operator supplies the target
  // machine's password in the browser, the server installs the harness PUBLIC key and verifies a
  // key-only login. Setting a machine up must not require the operator to run anything locally.
  const keygen = new SshKeygenGenerator(new ChildProcessRunner());
  const enrollSsh = ssh2EnrollmentPort();
  registerEnrollmentRoute(app, {
    registry,
    enroll: (target, handle, password) =>
      enrollMachine(target, handle, password, { custody, keygen, ssh: enrollSsh }),
    keyHandle: cfg.keyHandle
  });

  return app;
}

export function configFromEnv(env: Record<string, string | undefined>): ServerConfig {
  const adminToken = env["ADMIN_API_TOKEN"] ?? "";
  const chatUrl = chatUrlFrom(env["PANTHEON_CHAT_URL"]);
  const peta =
    env["PETA_URL"] && env["PETA_ADMIN_TOKEN"]
      ? { url: env["PETA_URL"], token: env["PETA_ADMIN_TOKEN"] }
      : undefined;
  const dbPath = env["PANTHEON_DB"] ?? resolve("data/control-plane.db");
  return {
    adminToken,
    dbPath,
    // An empty value (`.env.local.example` ships `PANTHEON_CONSOLE_SETTINGS=`) is "unset", as for every optional path here.
    consoleSettingsPath: env["PANTHEON_CONSOLE_SETTINGS"] || defaultConsoleSettingsPath(dbPath),
    keyDir: env["PANTHEON_KEY_DIR"] ?? defaultKeyDir(),
    keyHandle: env["PANTHEON_KEY_HANDLE"] ?? "harness",
    ...(env["PANTHEON_SESSION_DB"] ? { sessionDbPath: env["PANTHEON_SESSION_DB"] } : {}),
    ...(peta ? { peta } : {}),
    approvalSources: approvalSourcesFrom(env["PANTHEON_APPROVAL_SOURCES"]),
    ...(env["PANTHEON_OPERATOR_PASSWORD"] ? { operatorPassword: env["PANTHEON_OPERATOR_PASSWORD"] } : {}),
    ...(env["PANTHEON_SECURE_COOKIES"] === "true" ? { secureCookies: true } : {}),
    ...(chatUrl !== undefined ? { chatUrl } : {})
  };
}

async function main(): Promise<void> {
  const cfg = configFromEnv(process.env);
  const app = await createServer(cfg);
  const port = Number(process.env["PORT"] ?? "8088");
  const host = process.env["HOST"] ?? "0.0.0.0";
  await app.listen({ port, host });
  console.error(`pantheon control-plane listening on http://${host}:${port}  (harness: /harness)`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((err: unknown) => {
    console.error(`server failed to start: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
