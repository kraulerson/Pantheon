/**
 * Claude-CLI terminal WebSocket route (Task #16c, ADR-0005 / §9 C.6).
 *
 * `GET /terminal/:logicalName` (WebSocket). Behind the admin guard like every other non-public route
 * (TM-020: terminal access is gated by #9 auth). On connect it opens a key-only SSH PTY to the named
 * DevMachine and bridges it to the socket; the first frame is `{t:"ready", id}` (the reconnect
 * handle). A `?session=<id>` query reattaches to a still-live terminal (reconnectable, §9 C.6) —
 * ONLY if that terminal was opened for the same machine and the same target; otherwise a labeled
 * error frame (never a silent swap to another machine's shell). A reconnecting page sends `&from=<n>`
 * and keeps its terminal (BUGS #99). Without `from` (a reloaded page), a terminal opened with a remote
 * command (tmux) is not reattached: the same machine and command are dialled afresh, as a new open,
 * and the old terminal is ended with cause `replaced` once the new one is up (BUGS #100).
 *
 * tmux-aware launcher (M1 task 1): `?tmux=<name>` attaches the PTY to that EXACT tmux session
 * (`tmux attach-session -t =<name>`); `?tmux=<name>&create=1` runs the ruled attach-or-create line.
 * The name is allow-list validated BEFORE any SSH dial — an unsafe name (or a repeated query key)
 * gets a labeled error frame and never reaches a remote command (TM-020, CC2).
 *
 * Machine shells (F2 Task 7): `?shell=1` attaches the PTY to the machine's ONE shared plain-shell tmux
 * session, `sh-<logicalName>`, created on demand in the machine's configured projects root
 * (`machines.<name>.projectsRoot` in the console settings → `tmux new-session -A -s 'sh-<name>' -c '<root>'`).
 * `shell` is a flag (exactly `1`) and never travels with `tmux` or `create`: that upgrade is refused
 * with 400 before the handler runs. A machine without a root, or whose name cannot pass the tmux
 * allow-list, gets a labelled error frame — never a 500. A machine shell is created only through
 * `?shell=1`: `?tmux=sh-<…>&create=1` is a labelled refusal (a plain `?tmux=sh-<…>` attach stays, the
 * recorded D18 terminal-access residual).
 *
 * Every `?shell=1` open that dials (rulings T11-12, T11-17) is audited write-ahead in the console store, like
 * Submit: the machine is resolved first (a refused machine writes nothing); a mount without `consoleStore` refuses
 * the shell (fail closed); an `attempted` row (machine, `sh-<name>`, a fresh uuid key) goes in BEFORE the dial — no
 * row, no dial; once the PTY is up a `result` row `opened_shell` follows (tmux cannot tell a creation from a
 * re-attach before `new-session -A` runs), and a dial that fails writes `result failed`. A `result` row that cannot
 * be written after the PTY is up closes the PTY (the `attempted` row records the open). A reattach to a live
 * terminal (`?session=<id>&from=<n>`, no new dial) writes nothing; a reload (no `from`) dials and is audited like
 * any open (BUGS #100). Audit failures are logged at error level through the
 * route's structured logger (`log`, default stderr) BEFORE the PTY closes, with the request id as correlation id,
 * and the frame is labelled (never the error text). `server.ts` has the one production mount and passes the store.
 *
 * Every failed open — terminal or shell — is one `warn` line `terminal.open_failed` (triage 14): the machine, the
 * correlation id, whether it was a shell, a fixed reason and the error's class name, plus the ssh2 level and code an
 * SshConnectionError kept (BUGS #72); never its message, a path or user@host.
 *
 * The heavy lifting (resolve/fail-closed/connect, scrollback, framing) is the unit-tested gateway;
 * this file is the thin ws⇄DuplexSocket adapter. Mount it on an app that already has the #9/admin
 * auth hook (onRequest hooks apply to routes registered afterwards): `await registerTerminalRoute(...)`
 * after `buildApp` and before `listen`.
 */

import { randomUUID } from "node:crypto";
import websocketPlugin from "@fastify/websocket";
import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import { STDERR_LOGGER, type PollerLogger } from "../../console/poller.js";
import type { SqliteConsoleStore } from "../../console/store.js";
import { SshConnectionError, type RemoteCommand, type TerminalSession } from "../../devmachine/connection.js";
import type { SshTarget } from "../../devmachine/provisioning.js";
import {
  attachSocket,
  HEARTBEAT_MS,
  openTerminalForMachine,
  resolveConnectableMachine,
  TerminalError,
  TerminalRegistry,
  type DuplexSocket,
  type MachineLookup,
  type ManagedTerminal
} from "../../devmachine/terminal-gateway.js";
import { buildTmuxAttachCommand, isSafeTmuxSessionName, TMUX_SESSION_NAME_MAX, TmuxError } from "../../devmachine/tmux.js";

export interface TerminalRouteDeps {
  readonly registry: MachineLookup;
  readonly terminals: TerminalRegistry;
  /** Inject the SSH connect step (real: `connectTerminal` bound to custody). */
  readonly connect: (target: SshTarget, handle: string, command?: RemoteCommand) => Promise<TerminalSession>;
  /**
   * Machine shells (F2 Task 7): the machine's configured projects root, bound to the loaded console settings.
   * Absent, or answering undefined → `?shell=1` gets the labelled "no projects root configured" frame.
   */
  readonly projectsRootFor?: (logicalName: string) => string | undefined;
  /**
   * Audit sink for the machine-shell rows (`attempted`, then `opened_shell` or `failed`: rulings T11-12, T11-17).
   * Absent → `?shell=1` is refused with a labelled frame (fail closed). Test harnesses mount this route without the
   * store for plain terminals; `server.ts` has the one production mount and passes it.
   */
  readonly consoleStore?: Pick<SqliteConsoleStore, "appendSubmitLog">;
  /** Structured logger for the audit-failure and failed-open lines (production: `stderrLogger({ module: "terminal-route" })`); default {@link STDERR_LOGGER}. */
  readonly log?: PollerLogger;
}

/** Query values may arrive as arrays when a key is repeated — every consumer narrows explicitly. */
interface TerminalQuery {
  session?: string | string[];
  /** With `session`: how much output the reconnecting browser terminal has received (BUGS #99). */
  from?: string | string[];
  tmux?: string | string[];
  create?: string | string[];
  shell?: string | string[];
}

/** Adapt a `ws` WebSocket to the transport-agnostic {@link DuplexSocket} the gateway speaks. */
function adaptWs(socket: WebSocket): DuplexSocket {
  return {
    send: (data) => socket.send(data),
    onMessage: (cb) => socket.on("message", (data: Buffer) => cb(data.toString())),
    onClose: (cb) => socket.on("close", () => cb()),
    close: () => socket.close()
  };
}

/**
 * The remote command for this connection, or undefined for a plain login shell. Throws TmuxError on an unsafe name,
 * and on `create=1` for a name in the machine-shell namespace: a machine shell is created only through `?shell=1`,
 * where it is audited (ruling T11-17).
 */
function remoteCommandFor(query: TerminalQuery): RemoteCommand | undefined {
  if (query.tmux === undefined) return undefined;
  if (typeof query.tmux !== "string") throw new TmuxError("invalid tmux session name — expected exactly one value");
  const create = query.create === "1";
  if (create && query.tmux.startsWith(SHELL_PREFIX)) throw new TmuxError("a machine shell (sh-…) is opened only through ?shell=1");
  return buildTmuxAttachCommand(query.tmux, { create });
}

/** True when `shell` is present but is not the bare flag `1`, or travels with `tmux` / `create` (those name a tmux tab). */
function isContradictoryShellQuery(query: TerminalQuery): boolean {
  if (query.shell === undefined) return false;
  return query.shell !== "1" || query.tmux !== undefined || query.create !== undefined;
}

/** Every machine shell is the tmux session `sh-<logicalName>`. */
const SHELL_PREFIX = "sh-";

/** A labelled refusal that keeps its cause for debugging; the socket frame carries the message only, never the cause. */
function refusal(message: string, cause: unknown): TerminalError {
  const err = new TerminalError(message);
  err.cause = cause;
  return err;
}

/** Prefix and logical name must together fit the tmux session-name cap, so a machine name has at most this many characters. */
const MAX_SHELL_MACHINE_NAME_CHARS = TMUX_SESSION_NAME_MAX - SHELL_PREFIX.length;

/** What the socket attaches to: the remote command (undefined = login shell) and, for `?shell=1`, the shell's tmux session name. */
interface TerminalTarget {
  readonly command: RemoteCommand | undefined;
  readonly shell?: string;
}

/**
 * The machine shell's target. The name is allow-listed BEFORE the root is looked up or any command text exists; both
 * refusals are labelled frames (the handler's catch) naming the machine — never an error escaping toward the browser.
 */
function shellTargetFor(logicalName: string, deps: TerminalRouteDeps): TerminalTarget {
  const shell = `${SHELL_PREFIX}${logicalName}`;
  if (!isSafeTmuxSessionName(shell)) {
    throw new TmuxError(
      `machine name ${logicalName} cannot name a tmux shell session (letters, digits, '_' and '-' only, at most ${MAX_SHELL_MACHINE_NAME_CHARS} characters)`
    );
  }
  const cwd = deps.projectsRootFor?.(logicalName);
  if (cwd === undefined) {
    throw new TerminalError(`no projects root configured for ${logicalName} — add machines.${logicalName}.projectsRoot to the console settings file`);
  }
  return { command: buildTmuxAttachCommand(shell, { create: true, cwd }), shell };
}

export async function registerTerminalRoute(app: FastifyInstance, deps: TerminalRouteDeps): Promise<void> {
  await app.register(websocketPlugin);
  const log = deps.log ?? STDERR_LOGGER;
  const now = (): string => new Date().toISOString();

  /** One structured line; a throwing logger must not break the answer (the poller's rule — the fallback is stderr). */
  const logLine = (level: "info" | "warn" | "error", fields: Record<string, unknown>, msg: string): void => {
    try {
      log[level](fields, msg);
    } catch {
      STDERR_LOGGER[level]({ ...fields, loggerFailed: true }, msg);
    }
  };

  /**
   * One `console.shell_audit_failed` line per audit row that could not be written: machine, which row, the request id
   * as correlation id and the error's name + message (a SQLite error carries no secrets; an Error would JSON-serialise
   * to `{}`, so it is flattened; the root path and frame text are never logged).
   */
  const logAuditFailed = (logicalName: string, correlationId: string, row: "attempted" | "result", err: unknown, msg: string): void => {
    const error = err instanceof Error ? { name: err.name, message: err.message } : { message: String(err) };
    logLine("error", { event: "console.shell_audit_failed", machine: logicalName, row, correlationId, err: error }, msg);
  };

  /**
   * Triage 14 (L12): one warn line per failed open — a fixed reason and the error's class (and, BUGS #72, the ssh2
   * `level` and `code` an SshConnectionError kept), never its message (an SSH error carries user@host), a path or the
   * frame text.
   */
  const logOpenFailed = (logicalName: string, correlationId: string, shell: boolean, err: unknown): void => {
    const reason = err instanceof TerminalError || err instanceof TmuxError ? "refused" : err instanceof SshConnectionError ? "connect_failed" : "open_failed";
    const errName = err instanceof Error ? err.name : typeof err;
    const ssh = err instanceof SshConnectionError ? err.sshCause : undefined;
    const sshFields = { ...(ssh?.level !== undefined ? { sshLevel: ssh.level } : {}), ...(ssh?.code !== undefined ? { sshCode: ssh.code } : {}) };
    logLine("warn", { event: "terminal.open_failed", machine: logicalName, shell, reason, errName, ...sshFields, correlationId }, "terminal open failed");
  };

  /**
   * A new machine-shell PTY, audited write-ahead (rulings T11-12, T11-17): the machine first (a refused machine writes
   * nothing), the store (absent → refused), the `attempted` row (no row → no dial), the dial (a failure → `result
   * failed`), then `result opened_shell` (a failure → the error line, THEN the PTY closed, a labelled refusal).
   */
  async function openShell(logicalName: string, command: RemoteCommand, shell: string, correlationId: string): Promise<ManagedTerminal> {
    resolveConnectableMachine(logicalName, deps.registry);
    const store = deps.consoleStore;
    if (store === undefined) throw new TerminalError("machine shell refused — this terminal mount keeps no audit log");
    const fields = { idempotencyKey: randomUUID(), machine: logicalName, tmuxSession: shell };
    try {
      store.appendSubmitLog({ ...fields, at: now(), rowKind: "attempted" });
    } catch (err) {
      logAuditFailed(logicalName, correlationId, "attempted", err, "console shell: audit row not written; nothing dialled");
      throw refusal("machine shell refused — its audit row could not be written", err);
    }
    let term: ManagedTerminal;
    try {
      term = await openTerminalForMachine(logicalName, deps, { command });
    } catch (err) {
      try {
        store.appendSubmitLog({ ...fields, at: now(), rowKind: "result", outcome: "failed", reason: "open_failed" });
      } catch (second) {
        logAuditFailed(logicalName, correlationId, "result", second, "console shell: audit row not written; the open failed");
      }
      throw err;
    }
    try {
      store.appendSubmitLog({ ...fields, at: now(), rowKind: "result", outcome: "opened_shell" });
    } catch (err) {
      // Triage 61: the line goes out before the PTY closes.
      logAuditFailed(logicalName, correlationId, "result", err, "console shell: audit row not written; session closed");
      term.close();
      throw refusal("machine shell closed — its audit row could not be written", err);
    }
    return term;
  }

  app.get<{ Params: { logicalName: string }; Querystring: TerminalQuery }>(
    "/terminal/:logicalName",
    {
      websocket: true,
      // BUGS #80: the automatic HEAD twin of this GET would run the WebSocket handler on a plain request and answer 500.
      exposeHeadRoute: false,
      // A contradictory query refuses the UPGRADE itself (400): the socket never opens, so nothing is dialled.
      preValidation: async (req, reply) => {
        if (isContradictoryShellQuery(req.query)) await reply.code(400).send({ error: "bad_request" });
      }
    },
    async (socket, req) => {
      const ws = adaptWs(socket);
      const { logicalName } = req.params;
      const reconnectId = typeof req.query.session === "string" ? req.query.session : undefined;
      try {
        // Validate the target FIRST so an unsafe name (or an unusable shell) never reaches openTerminalForMachine.
        const target: TerminalTarget = req.query.shell === undefined ? { command: remoteCommandFor(req.query) } : shellTargetFor(logicalName, deps);
        // BUGS #99: `from` is the output position a reconnecting page has reached; absent or malformed, there is none.
        const from = typeof req.query.from === "string" && /^\d{1,15}$/.test(req.query.from) ? Number(req.query.from) : undefined;
        // Reattach to a still-live terminal if a valid session id was supplied; else open a new one.
        const existing = reconnectId ? deps.terminals.get(reconnectId) : undefined;
        const live = existing !== undefined && !existing.isClosed ? existing : undefined;
        const origin = live?.origin;
        if (origin && (origin.logicalName !== logicalName || origin.command !== target.command)) {
          throw new TerminalError("that session id does not belong to this machine and target — open a new terminal");
        }
        // BUGS #100: a page that reloads onto a live tmux terminal (an id, no position) gets a fresh attach. The 64 KiB
        // replay may no longer hold what tmux set up on the browser terminal (alternate screen, bracketed paste), and
        // tmux never sends that again to a client it believes is set up; a new dial is a new tmux client, set up from
        // scratch. The old terminal is ended once its successor is up (below). A plain login shell keeps the replay.
        const replaced = live !== undefined && from === undefined && target.command !== undefined ? live : undefined;
        let term: ManagedTerminal;
        if (live !== undefined && replaced === undefined) {
          term = live;
        } else if (target.shell !== undefined && target.command !== undefined) {
          term = await openShell(logicalName, target.command, target.shell, req.id);
        } else {
          term = await openTerminalForMachine(logicalName, deps, target.command === undefined ? {} : { command: target.command });
        }
        if (term !== existing && socket.readyState !== socket.OPEN) {
          // BUGS #49: the browser left while the SSH dial was in flight (a reload or a closed tab during
          // "Connecting…"). Its close event and any close frame are already gone, so nothing would ever detach or
          // close this terminal, and nobody holds its id: end it now.
          logLine(
            "warn",
            { event: "terminal.open_abandoned", machine: logicalName, shell: req.query.shell !== undefined, correlationId: req.id },
            "terminal open abandoned: the browser left during the dial; session ended"
          );
          term.close();
          return;
        }
        replaced?.close("replaced"); // BUGS #100: its tmux client detaches; the tmux session keeps running
        // BUGS #99: one line per attach, per detach (with the WebSocket close code) and per end (with its cause), so
        // a "disconnected" in the browser can be traced. The reconnect id is a handle: only its first 8 characters
        // are logged, enough to follow one terminal through the journal.
        const life = { machine: logicalName, shell: req.query.shell !== undefined, terminal: term.id.slice(0, 8) };
        const resume = reconnectId === undefined ? "none" : term === existing ? "reattached" : replaced !== undefined ? "refreshed" : "expired";
        if (term !== existing) term.onEnded((cause) => logLine("info", { event: "terminal.ended", ...life, cause }, "terminal ended"));
        socket.on("close", (code: number) => logLine("info", { event: "terminal.detached", ...life, closeCode: code, correlationId: req.id }, "terminal detached"));
        logLine("info", { event: "terminal.attached", ...life, resume, correlationId: req.id }, "terminal attached");
        // BUGS #99: `pos` is where this client starts counting output; `from` is honoured for a reattach only;
        // `hb` announces the heartbeat, so the page knows how long a silence means a dead connection.
        const resumeFrom = term === existing ? from : undefined;
        ws.send(JSON.stringify({ t: "ready", id: term.id, pos: term.startPosition(resumeFrom), hb: HEARTBEAT_MS }));
        attachSocket(ws, term, resumeFrom);
      } catch (err) {
        logOpenFailed(logicalName, req.id, req.query.shell !== undefined, err);
        const known = err instanceof TerminalError || err instanceof TmuxError;
        ws.send(JSON.stringify({ t: "e", m: known ? err.message : "terminal open failed" }));
        ws.close();
      }
    }
  );
}
