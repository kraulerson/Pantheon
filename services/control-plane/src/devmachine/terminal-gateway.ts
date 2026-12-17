/**
 * Terminal gateway (Task #16c, ADR-0005 / §9 C.6) — the transport-agnostic core of the
 * SSH→PTY→WebSocket bridge.
 *
 * `ManagedTerminal` wraps a {@link TerminalSession} with a bounded scrollback ring and an
 * attach/detach lifecycle: a dropped WebSocket DETACHES (the SSH session keeps running for
 * `DETACH_GRACE_MS`, BUGS #49) so the operator can reconnect and reattach to a live shell. `attachSocket` wires a {@link DuplexSocket}
 * to a ManagedTerminal with a tiny JSON frame protocol. `TerminalRegistry` tracks live terminals by
 * id and auto-evicts on close.
 *
 * Security (ADR-0005/TM-020): the bridge forwards ONLY operator-typed input frames to the PTY; it
 * never injects recalled `trusted:false` content. Malformed/unknown frames are ignored (fail safe).
 * `resolveConnectableMachine` is the ONE place the fail-closed machine rules live (unknown /
 * disabled / unprovisioned never dial) — the terminal route and the tmux list route both use it.
 */

import { randomUUID } from "node:crypto";
import { type DevMachine } from "../registry/types.js";
import { type RemoteCommand, type TerminalSession } from "./connection.js";
import { type SshTarget } from "./provisioning.js";

/** A transport-agnostic duplex (a real WebSocket is adapted to this in the Fastify route). */
export interface DuplexSocket {
  send(data: string): void;
  onMessage(cb: (raw: string) => void): void;
  onClose(cb: () => void): void;
  close(): void;
}

/**
 * Client→server frames: input keystrokes, PTY resize, and an EXPLICIT close (`{t:"c"}`, BUGS #33).
 * A dropped socket only detaches (reconnectable); an explicit close ends the SSH session, so a
 * closed tmux tab does not leave a ghost tmux client attached on the dev machine.
 */
type ClientFrame = { t: "i"; d: string } | { t: "r"; c: number; r: number } | { t: "c" } | { t: "p" };

/**
 * How often an open socket is sent a heartbeat (BUGS #99). A connection can die without the browser being told
 * (Karl, 2026-12-07: the terminal stopped responding well before any status changed); the page can only notice
 * silence if a live connection is never silent. The page reads this from the ready frame and treats three missed
 * beats as a lost connection.
 */
export const HEARTBEAT_MS = 15_000;
function heartbeatFrame(): string {
  return JSON.stringify({ t: "h" });
}

/** Server→client frames: PTY output, session exit. (Errors use `{t:"e",m}`.) */
function outputFrame(data: string): string {
  return JSON.stringify({ t: "o", d: data });
}
/**
 * Output a client has to draw but must not answer (BUGS #96): the scrollback still holds the queries tmux sent
 * when its client attached, and a fresh browser terminal would answer them into the PTY a second time.
 */
function replayFrame(data: string): string {
  return JSON.stringify({ t: "o", d: data, replay: true });
}
/**
 * Output a reconnecting client missed (BUGS #99; review R1-2): drawn, never answered either. It can hold a question
 * whose asker stopped waiting long ago (tmux's attach-time queries, when the link died before the page got them),
 * and tmux hands a late answer to the shell as typed keys.
 */
function missedFrame(data: string): string {
  return JSON.stringify({ t: "o", d: data, missed: true });
}
function exitFrame(): string {
  return JSON.stringify({ t: "x" });
}

/** Parse + validate a client frame. Returns null for malformed/unknown input (fail safe). */
function parseClientFrame(raw: string): ClientFrame | null {
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof msg !== "object" || msg === null) return null;
  const m = msg as Record<string, unknown>;
  if (m["t"] === "i" && typeof m["d"] === "string") return { t: "i", d: m["d"] };
  if (m["t"] === "r" && Number.isInteger(m["c"]) && Number.isInteger(m["r"])) {
    return { t: "r", c: m["c"] as number, r: m["r"] as number };
  }
  if (m["t"] === "c") return { t: "c" };
  if (m["t"] === "p") return { t: "p" };
  return null;
}

const DEFAULT_SCROLLBACK_BYTES = 64 * 1024;

/**
 * How long a terminal with no client attached is kept before its SSH session is ended (BUGS #49, Karl's ruling
 * 2026-11-10). A page whose connection drops reconnects well inside it (a reloaded page onto a tmux terminal is
 * given a fresh attach instead, BUGS #100); a tab that never comes back no longer leaves an SSH session and a tmux
 * client behind on the dev machine.
 */
export const DETACH_GRACE_MS = 120_000;

/**
 * Why a terminal ended (BUGS #99): the browser's close frame, nobody attached for {@link DETACH_GRACE_MS}, the
 * remote side on its own (the shell exited, or the SSH connection dropped), the service closed it, or a reloaded
 * page was given a fresh attach in its place (`replaced`, BUGS #100).
 */
export type TerminalEndCause = "client_closed" | "grace_expired" | "session_ended" | "closed" | "replaced";

/** Where a terminal was opened: the machine and the (allow-listed) remote command, if any. */
export interface TerminalOrigin {
  readonly logicalName: string;
  readonly command: RemoteCommand | undefined;
}

export class ManagedTerminal {
  private scrollback = "";
  private sink: ((frame: string) => void) | undefined;
  private closed = false;
  private graceTimer: ReturnType<typeof setTimeout> | undefined;
  /** True once a client has attached: from then on the scrollback goes out as a replay, to be drawn and not answered. */
  private everAttached = false;
  /** UTF-16 units of output ever produced: the position a client counts along with (BUGS #99). */
  private emitted = 0;
  private endCause: TerminalEndCause | undefined;
  private readonly endListeners: Array<(cause: TerminalEndCause) => void> = [];
  /**
   * Set by {@link openTerminalForMachine}; a reattach (`?session=<id>`) must present the SAME
   * machine + target or be refused — a session id never silently swaps to another machine's shell.
   */
  origin: TerminalOrigin | undefined;

  constructor(
    readonly id: string,
    private readonly session: TerminalSession,
    private readonly maxScrollbackBytes: number = DEFAULT_SCROLLBACK_BYTES
  ) {
    this.session.onData((chunk) => this.onOutput(chunk.toString("utf8")));
    this.session.onClose(() => this.onClosed());
    this.startGrace(); // nobody is attached yet
  }

  private clearGrace(): void {
    if (this.graceTimer !== undefined) clearTimeout(this.graceTimer);
    this.graceTimer = undefined;
  }

  private startGrace(): void {
    this.clearGrace();
    if (this.closed) return;
    this.graceTimer = setTimeout(() => this.close("grace_expired"), DETACH_GRACE_MS);
    this.graceTimer.unref?.(); // never keeps the process alive
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private onOutput(text: string): void {
    this.emitted += text.length;
    this.scrollback = (this.scrollback + text).slice(-this.maxScrollbackBytes);
    this.sink?.(outputFrame(text));
  }

  private onClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearGrace();
    this.sink?.(exitFrame());
    const cause = this.endCause ?? "session_ended";
    for (const cb of this.endListeners) cb(cause);
  }

  /** Subscribe to the end of this terminal; called once, with the cause (BUGS #99). */
  onEnded(cb: (cause: TerminalEndCause) => void): void {
    this.endListeners.push(cb);
  }

  /**
   * What a client attaching now is sent first (BUGS #99). A reconnecting browser terminal still holds its screen
   * and says how much output it has received (`from`): when the scrollback still reaches back that far it gets
   * exactly the rest, marked as missed. Any other client gets the whole scrollback: as live output when it is the
   * first client (nobody has answered tmux's questions yet), as a replay after that.
   */
  private tailFor(from?: number): { text: string; kind: "live" | "replay" | "missed" } {
    if (from !== undefined && Number.isInteger(from) && from >= 0 && from <= this.emitted) {
      const missed = this.emitted - from;
      if (missed <= this.scrollback.length) return { text: this.scrollback.slice(this.scrollback.length - missed), kind: "missed" };
    }
    return { text: this.scrollback, kind: this.everAttached ? "replay" : "live" };
  }

  /** The output position of the first character {@link attach} would send now: where the client starts counting. */
  startPosition(from?: number): number {
    return this.emitted - this.tailFor(from).text.length;
  }

  /**
   * Attach a client sink (reconnect): replay the scrollback, then stream live output. What was buffered before the
   * FIRST client goes out as live output (tmux may have asked its questions before the socket was wired and nobody
   * has answered them); for every later client it is marked as a replay (BUGS #96).
   */
  attach(sink: (frame: string) => void, from?: number): void {
    this.clearGrace();
    const tail = this.tailFor(from);
    this.everAttached = true;
    // One client at a time. A client that is replaced (the same terminal opened from a duplicated browser tab) is
    // told its view has ended, rather than being left looking connected while it receives nothing.
    // The new sink is in place BEFORE the old one is told: a transport that reports its own close from inside
    // send() then detaches as a stale sink, and cannot start a grace timer under the new client.
    const replaced = this.sink;
    this.sink = sink;
    if (replaced !== undefined && replaced !== sink) replaced(exitFrame());
    if (tail.text.length > 0) sink(tail.kind === "replay" ? replayFrame(tail.text) : tail.kind === "missed" ? missedFrame(tail.text) : outputFrame(tail.text));
    if (this.closed) sink(exitFrame());
  }

  /**
   * Detach the current client WITHOUT killing the SSH session at once: it survives a dropped socket for
   * {@link DETACH_GRACE_MS}, then is ended unless a client reattached. With `sink`, only that client is detached —
   * an old socket whose close arrives after a newer one attached must not silence or time out the newer one.
   */
  detach(sink?: (frame: string) => void): void {
    if (sink !== undefined && this.sink !== sink) return;
    this.sink = undefined;
    this.startGrace();
  }

  /** True while `sink` is the attached client (false once it was detached or replaced). */
  isAttached(sink: (frame: string) => void): boolean {
    return this.sink === sink;
  }

  /** Operator keystrokes → remote PTY (ignored once closed). */
  input(data: string): void {
    if (!this.closed) this.session.write(data);
  }

  /** Resize the remote PTY (cols, rows). */
  resize(cols: number, rows: number): void {
    if (!this.closed) this.session.resize(cols, rows);
  }

  /** Explicit teardown of the SSH session; the first cause given is the one reported. */
  close(cause: TerminalEndCause = "closed"): void {
    this.endCause ??= cause;
    this.clearGrace();
    this.session.close();
  }
}

/**
 * Wire a duplex socket to a managed terminal. Socket close => detach (reconnectable for a grace period); `{t:"c"}` => end.
 * While the socket is open it gets a heartbeat every {@link HEARTBEAT_MS}, and a probe (`{t:"p"}`) is answered with
 * one at once (BUGS #99).
 */
export function attachSocket(socket: DuplexSocket, term: ManagedTerminal, from?: number): void {
  const sink = (frame: string): void => socket.send(frame);
  term.attach(sink, from);
  socket.onMessage((raw) => {
    const frame = parseClientFrame(raw);
    if (!frame) return;
    if (!term.isAttached(sink)) return; // a replaced client no longer drives (or closes) this terminal
    if (frame.t === "i") term.input(frame.d);
    else if (frame.t === "r") term.resize(frame.c, frame.r);
    else if (frame.t === "p") socket.send(heartbeatFrame());
    else term.close("client_closed"); // explicit tab close: end the SSH session (the registry evicts on close)
  });
  const beat = setInterval(() => socket.send(heartbeatFrame()), HEARTBEAT_MS);
  beat.unref?.(); // never keeps the process alive
  socket.onClose(() => {
    clearInterval(beat);
    term.detach(sink);
  });
}

/** Tracks live terminals by id; auto-evicts when the underlying session closes. */
export class TerminalRegistry {
  private readonly terminals = new Map<string, ManagedTerminal>();

  register(id: string, session: TerminalSession, maxScrollbackBytes?: number): ManagedTerminal {
    const term =
      maxScrollbackBytes === undefined
        ? new ManagedTerminal(id, session)
        : new ManagedTerminal(id, session, maxScrollbackBytes);
    this.terminals.set(id, term);
    // Auto-evict on close so the map never accumulates dead sessions.
    session.onClose(() => this.terminals.delete(id));
    return term;
  }

  get(id: string): ManagedTerminal | undefined {
    return this.terminals.get(id);
  }

  remove(id: string): void {
    const term = this.terminals.get(id);
    if (!term) return;
    this.terminals.delete(id);
    term.close();
  }

  get size(): number {
    return this.terminals.size;
  }
}

/** Terminal-open failures (unknown / unprovisioned / disabled machine). Carries no key material. */
export class TerminalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TerminalError";
  }
}

export interface MachineLookup {
  getDevMachineByLogicalName(logicalName: string): DevMachine | undefined;
}

export interface ConnectableMachine {
  readonly target: SshTarget;
  /** Custody handle of the key to dial with — an opaque reference, never key material. */
  readonly handle: string;
}

/**
 * Resolve a DevMachine by logicalName and fail closed if it is unknown / disabled / unprovisioned.
 * The single source of the "may we dial this machine at all" rule (TM-020).
 */
export function resolveConnectableMachine(logicalName: string, registry: MachineLookup): ConnectableMachine {
  const machine = registry.getDevMachineByLogicalName(logicalName);
  if (!machine) throw new TerminalError(`no dev machine with logicalName '${logicalName}'`);
  if (!machine.enabled) throw new TerminalError(`dev machine '${logicalName}' is disabled`);
  if (!machine.provisioned || machine.sshKeyHandle === "") {
    throw new TerminalError(`dev machine '${logicalName}' is not provisioned`);
  }
  return {
    target: { logicalName: machine.logicalName, host: machine.host, port: machine.port, user: machine.user },
    handle: machine.sshKeyHandle
  };
}

export interface OpenTerminalDeps {
  readonly registry: MachineLookup;
  readonly terminals: TerminalRegistry;
  /**
   * Inject the SSH connect step (real: `connectTerminal` bound to custody). `command`, when given,
   * runs on the PTY instead of the login shell (tmux attach) — already allow-list validated upstream.
   */
  readonly connect: (target: SshTarget, handle: string, command?: RemoteCommand) => Promise<TerminalSession>;
}

export interface OpenTerminalOptions {
  readonly command?: RemoteCommand;
}

/**
 * Resolve a DevMachine by logicalName, fail closed if it is unknown / unprovisioned / disabled,
 * then open a key-only SSH terminal and register it. Returns the ManagedTerminal (its `id` is the
 * reconnect handle). Never dials an unprovisioned machine.
 */
export async function openTerminalForMachine(
  logicalName: string,
  deps: OpenTerminalDeps,
  opts: OpenTerminalOptions = {}
): Promise<ManagedTerminal> {
  const { target, handle } = resolveConnectableMachine(logicalName, deps.registry);
  const session = opts.command === undefined ? await deps.connect(target, handle) : await deps.connect(target, handle, opts.command);
  const term = deps.terminals.register(randomUUID(), session);
  term.origin = { logicalName, command: opts.command };
  return term;
}
