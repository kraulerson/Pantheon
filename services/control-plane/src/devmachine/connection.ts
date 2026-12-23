/**
 * Server-side SSH→PTY broker for a Claude-CLI terminal (Task #16c foundation, ADR-0005, TM-020).
 *
 * `connectTerminal` resolves the harness private key from custody (server-side, by handle), opens a
 * KEY-ONLY ssh2 connection to the DevMachine, and requests a remote PTY via `shell()` — or, when a
 * remote command is given (M1 task 1: tmux attach), `exec()`s that command on a PTY. The returned
 * {@link TerminalSession} is a thin duplex the WebSocket bridge pumps to/from xterm.js. The private
 * key is captured in a closure here and never placed on the session object, never logged, never
 * sent to the browser (#14b).
 *
 * `runRemoteCommand` is the non-interactive capture variant (no PTY) used for `tmux list-sessions`:
 * it collects stdout/stderr/exit code with a BYTE-accurate cap (decoded once, at the end, so a
 * multi-byte sequence split across packets is never corrupted), times out fail-closed, and always
 * closes the connection.
 *
 * Both paths are bounded by an overall timeout (handshake AND channel open), and a synchronous
 * throw from the ssh2 client (unparseable key, bad username) is converted into a sanitized
 * {@link SshConnectionError} — never a raw error, never key material.
 *
 * The remote command is the branded {@link RemoteCommand} type: it can only be minted by the
 * allow-listing builders in `tmux.ts`, `console/probe-command.ts`, `console/deliver-command.ts`,
 * `console/session-command.ts` and `console/project-command.ts`, so a plain attacker-influenced string
 * cannot reach `exec` without a deliberate cast (TM-020).
 *
 * The ssh2 client is injected via {@link SshClientFactory} so the lifecycle is unit-testable; the
 * default factory wraps the real `ssh2.Client`.
 */

import { StringDecoder } from "node:string_decoder";
import { Client as Ssh2Client } from "ssh2";
import { type KeyCustody } from "./custody.js";
import { type SshTarget } from "./provisioning.js";

/**
 * A remote command that has passed allow-list validation. Minted ONLY by the allow-listing builders in
 * `tmux.ts`, `console/probe-command.ts`, `console/deliver-command.ts`, `console/session-command.ts` and
 * `console/project-command.ts` — the brand makes an unvalidated string a compile error at the exec seam.
 */
export type RemoteCommand = string & { readonly __brand: "RemoteCommand" };

/** Minimal slice of an ssh2 PTY channel (a duplex stream) that the broker uses. */
export interface SshStream {
  write(data: string): void;
  on(event: "data" | "close", cb: (chunk?: Buffer) => void): this;
  setWindow(rows: number, cols: number, height: number, width: number): void;
  end(): void;
}

/** Minimal slice of an ssh2 exec channel: stdout as `data`, the exit code on `close`, separate stderr. */
export interface SshExecStream {
  on(event: "data", cb: (chunk: Buffer) => void): this;
  on(event: "close", cb: (code: number | null) => void): this;
  readonly stderr: { on(event: "data", cb: (chunk: Buffer) => void): unknown };
  /** Close this channel only (ssh2 `Channel.close()`); the connection pool uses it to abandon a timed-out command. */
  close?(): void;
}

/** Minimal slice of the ssh2 `Client` the broker depends on. */
export interface SshClient {
  on(event: string, cb: (...args: never[]) => void): this;
  connect(cfg: Record<string, unknown>): void;
  shell(opts: unknown, cb: (err: Error | undefined, stream: SshStream) => void): void;
  exec(
    command: string,
    options: { readonly pty?: { readonly term: string } },
    cb: (err: Error | undefined, stream: SshStream & SshExecStream) => void
  ): void;
  end(): void;
}

export type SshClientFactory = () => SshClient;

/** A live interactive terminal session over SSH. Operator-driven I/O — not fed recalled content. */
export interface TerminalSession {
  /** Send operator keystrokes/input to the remote PTY. */
  write(input: string): void;
  /** Subscribe to remote PTY output. */
  onData(cb: (chunk: Buffer) => void): void;
  /** Subscribe to session close (remote shell exited or connection dropped). */
  onClose(cb: () => void): void;
  /** Resize the remote PTY (cols, rows) — e.g. when the xterm.js viewport changes. */
  resize(cols: number, rows: number): void;
  /** Tear the session down (ends the PTY stream and the SSH connection). */
  close(): void;
}

export interface TerminalDeps {
  readonly custody: KeyCustody;
  readonly clientFactory?: SshClientFactory;
}

export interface ConnectOptions {
  /** Remote command to run on the PTY instead of the login shell (e.g. a tmux attach line). */
  readonly command?: RemoteCommand;
  /** Overall budget for handshake + channel open (default 20 s). On expiry the connection is torn down. */
  readonly timeoutMs?: number;
}

export interface RemoteCommandOptions {
  /** Overall budget for connect + run (default 10 s). On expiry the connection is torn down. */
  readonly timeoutMs?: number;
  /** Cap on captured stdout and stderr, each, in BYTES (default 64 KiB). */
  readonly maxOutputBytes?: number;
}

export interface RemoteCommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 20_000;
const DEFAULT_REMOTE_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024;

/**
 * Where a {@link runRemoteCommand} failure happened (ruling T11-18): `before_exec` — the exec request was never sent,
 * so nothing ran on the machine; `after_exec` — `exec()` had been asked for, so the command may have run (in part).
 */
export type SshFailurePhase = "before_exec" | "after_exec";

/**
 * What ssh2 said about a failure (BUGS #72), for the log only — never sent to a client: the error's class, its ssh2
 * `level` (`client-socket`, `client-timeout`, `client-authentication`, `client-dns`, `client-ssh`, `protocol`) and a
 * code-shaped `code` (`ECONNREFUSED`), each kept only when it has that shape. Never the error's message (D13 L6, triage
 * 14 L12): ssh2's text can carry a host or address, and a key that does not parse can be quoted in it.
 */
export interface SshFailureCause {
  readonly errName: string;
  readonly level?: string;
  readonly code?: string;
}

const CAUSE_LEVEL_RE = /^[a-z][a-z-]{0,31}$/;
const CAUSE_CODE_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

export function causeOf(err: unknown): SshFailureCause {
  const errName = err instanceof Error ? err.name : typeof err;
  const { level, code } = (typeof err === "object" && err !== null ? err : {}) as { readonly level?: unknown; readonly code?: unknown };
  return {
    errName,
    ...(typeof level === "string" && CAUSE_LEVEL_RE.test(level) ? { level } : {}),
    ...(typeof code === "string" && CAUSE_CODE_RE.test(code) ? { code } : {})
  };
}

/** SSH connect / PTY failures. Carries no key material and no raw ssh2 internals toward a client. */
export class SshConnectionError extends Error {
  /** Set by `runRemoteCommand` (additive; a terminal's failures and older callers carry none). */
  readonly phase?: SshFailurePhase;
  /** The ssh2 error behind it, for the log only (BUGS #72); none for a timeout, which has no ssh2 error. */
  readonly sshCause?: SshFailureCause;

  constructor(message: string, phase?: SshFailurePhase, sshCause?: SshFailureCause) {
    super(message);
    this.name = "SshConnectionError";
    if (phase !== undefined) this.phase = phase;
    if (sshCause !== undefined) this.sshCause = sshCause;
  }
}

/** A first-party token for why a `runRemoteCommand` dial failed — never the error's own text (ruling T11-18). */
export type RemoteFailureReason = "connect_failed" | "timeout" | "ssh_failed" | "exec_error";

/**
 * What a rejected `runRemoteCommand` says about the command (ruling T11-18). Anything but an `SshConnectionError`
 * with `phase: "after_exec"` — a dial refused before the exec request, a custody error, any other throw — never
 * reached the machine's shell: `mayHaveRun` false, reason `connect_failed`. Once the exec request was sent the
 * command may have run: `timeout` (the overall timer fired), `exec_error` (the exec request failed) or `ssh_failed`
 * (the connection dropped), told apart by this module's own fixed message shapes.
 */
export function remoteCommandFailure(err: unknown): { readonly mayHaveRun: boolean; readonly reason: RemoteFailureReason } {
  if (!(err instanceof SshConnectionError) || err.phase !== "after_exec") return { mayHaveRun: false, reason: "connect_failed" };
  if (/^remote command on \S+ timed out after \d+ ms$/.test(err.message)) return { mayHaveRun: true, reason: "timeout" };
  if (/^failed to run a command on \S+$/.test(err.message)) return { mayHaveRun: true, reason: "exec_error" };
  return { mayHaveRun: true, reason: "ssh_failed" };
}

function makeSession(client: SshClient, stream: SshStream): TerminalSession {
  // BUGS #49: when the remote side ends the PTY (the shell or tmux client exited) the connection has no further
  // use. Without this it stayed open, idle, for as long as the service ran.
  stream.on("close", () => {
    try {
      client.end();
    } catch {
      /* best-effort teardown */
    }
  });
  return {
    write: (input) => stream.write(input),
    onData: (cb) => stream.on("data", (chunk) => cb(chunk ?? Buffer.alloc(0))),
    onClose: (cb) => stream.on("close", () => cb()),
    resize: (cols, rows) => stream.setWindow(rows, cols, 0, 0),
    close: () => {
      stream.end();
      client.end();
    }
  };
}

export function defaultFactory(): SshClient {
  return new Ssh2Client() as unknown as SshClient;
}

function makeClient(factory: SshClientFactory | undefined, target: SshTarget, phase?: SshFailurePhase): SshClient {
  try {
    return (factory ?? defaultFactory)();
  } catch {
    throw new SshConnectionError(`SSH client for ${target.logicalName} could not be created`, phase);
  }
}

/** Bytes-accurate accumulator: keeps at most `cap` bytes, decoded once (incomplete tail dropped). */
export class BoundedCapture {
  private readonly chunks: Buffer[] = [];
  private used = 0;
  constructor(private readonly cap: number) {}
  push(chunk: Buffer): void {
    const room = this.cap - this.used;
    if (room <= 0) return;
    const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
    this.chunks.push(part);
    this.used += part.length;
  }
  text(): string {
    // `write` (not `end`) so a truncated trailing multi-byte sequence is dropped, not replaced.
    return new StringDecoder("utf8").write(Buffer.concat(this.chunks));
  }
}

/**
 * Open a key-only SSH terminal session to `target` using the keypair stored under `handle`. Rejects
 * (fail closed, no session) if the machine is unprovisioned, the connection errors, the remote PTY
 * cannot be opened, or the overall timeout expires. With `opts.command`, the command runs on the
 * PTY instead of a login shell.
 */
export async function connectTerminal(
  target: SshTarget,
  handle: string,
  deps: TerminalDeps,
  opts: ConnectOptions = {}
): Promise<TerminalSession> {
  // Resolve BEFORE creating/connecting a client: an unprovisioned machine fails here, never dialing.
  const privateKey = await deps.custody.resolvePrivateKey(handle);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const client = makeClient(deps.clientFactory, target);

  return new Promise<TerminalSession>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const fail = (message: string, cause?: SshFailureCause): void =>
      finish(() => {
        try {
          client.end();
        } catch {
          /* best-effort teardown */
        }
        reject(new SshConnectionError(message, undefined, cause));
      });
    const timer = setTimeout(() => fail(`connection to ${target.logicalName} timed out after ${timeoutMs} ms`), timeoutMs);
    const onStream = (err: Error | undefined, stream: SshStream | undefined): void => {
      if (err || !stream) {
        fail(`failed to open a PTY on ${target.logicalName}`, err ? causeOf(err) : undefined);
        return;
      }
      finish(() => resolve(makeSession(client, stream)));
    };

    client.on("ready", () => {
      try {
        if (opts.command !== undefined) client.exec(opts.command, { pty: { term: "xterm-256color" } }, onStream);
        else client.shell({ term: "xterm-256color" }, onStream);
      } catch (err) {
        fail(`failed to open a PTY on ${target.logicalName}`, causeOf(err));
      }
    });

    client.on("error", (err: unknown) => fail(`SSH connection to ${target.logicalName} (${target.user}@${target.host}) failed`, causeOf(err)));

    // KEY-ONLY auth — no password, ever (#14b/TM-020). ssh2 can throw synchronously here.
    try {
      client.connect({ host: target.host, port: target.port, username: target.user, privateKey, readyTimeout: timeoutMs });
    } catch (err) {
      fail(`SSH connection to ${target.logicalName} could not be started`, causeOf(err));
    }
  });
}

/**
 * Run one non-interactive command on `target` over a key-only connection and capture its output.
 * Resolves with the exit code as data (a non-zero exit is not an exception); rejects with a
 * sanitized {@link SshConnectionError} on connect failure, exec failure, or timeout. The connection
 * is always closed afterwards. Same fail-closed rule as the terminal: no key in custody → no dial.
 * Every rejection from the dial onwards carries its `phase` (ruling T11-18): `execRequested` turns true
 * immediately before `client.exec(…)`, so a failure after it may have run the command.
 */
export async function runRemoteCommand(
  target: SshTarget,
  handle: string,
  command: RemoteCommand,
  deps: TerminalDeps,
  opts: RemoteCommandOptions = {}
): Promise<RemoteCommandResult> {
  const privateKey = await deps.custody.resolvePrivateKey(handle);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_REMOTE_TIMEOUT_MS;
  const cap = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const client = makeClient(deps.clientFactory, target, "before_exec");

  return new Promise<RemoteCommandResult>((resolve, reject) => {
    let settled = false;
    let execRequested = false;
    const stdout = new BoundedCapture(cap);
    const stderr = new BoundedCapture(cap);
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        client.end();
      } catch {
        /* best-effort teardown */
      }
      fn();
    };
    const fail = (message: string, cause?: SshFailureCause): void => {
      const phase: SshFailurePhase = execRequested ? "after_exec" : "before_exec";
      finish(() => reject(new SshConnectionError(message, phase, cause)));
    };
    const timer = setTimeout(() => fail(`remote command on ${target.logicalName} timed out after ${timeoutMs} ms`), timeoutMs);

    client.on("ready", () => {
      try {
        execRequested = true;
        client.exec(command, {}, (err, stream) => {
          if (err || !stream) {
            fail(`failed to run a command on ${target.logicalName}`, err ? causeOf(err) : undefined);
            return;
          }
          stream.on("data", (chunk: Buffer) => stdout.push(chunk));
          stream.stderr.on("data", (chunk) => stderr.push(chunk));
          stream.on("close", (code: number | null) => finish(() => resolve({ code: code ?? -1, stdout: stdout.text(), stderr: stderr.text() })));
        });
      } catch (err) {
        fail(`failed to run a command on ${target.logicalName}`, causeOf(err));
      }
    });

    client.on("error", (err: unknown) => fail(`SSH connection to ${target.logicalName} (${target.user}@${target.host}) failed`, causeOf(err)));

    // KEY-ONLY auth — no password, ever (#14b/TM-020). readyTimeout bounds the handshake too.
    try {
      client.connect({ host: target.host, port: target.port, username: target.user, privateKey, readyTimeout: timeoutMs });
    } catch (err) {
      fail(`SSH connection to ${target.logicalName} could not be started`, causeOf(err));
    }
  });
}
