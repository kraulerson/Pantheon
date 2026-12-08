// @vitest-environment jsdom
/**
 * `pantheonOpenTerminal`, the one bootstrap every hosted terminal goes through.
 *
 * BUGS #96 — a replayed scrollback must not make the browser terminal talk to the machine. UAT-7, 2026-12-07: after
 * a page reload the shell drawer reattached to its terminal and the shell received characters nobody typed
 * ("0cclear: command not found"). Reproduced with a real xterm in headless Chrome against a local tmux: the broker
 * replays its scrollback into the fresh terminal; the scrollback still holds the queries tmux sent when its client
 * attached (`CSI c`, `CSI > c`, OSC 10 and 11); xterm answers them again through `onData`; tmux already has its
 * answers and passes `ESC [ ? 1 ; 2 c` and `ESC [ > 0 ; 276 ; 0 c` on to the shell as keys.
 *
 * BUGS #99 — a terminal whose WebSocket breaks reconnects by itself. Karl, 2026-12-07: "I keep getting a
 * disconnected on the webpage when I'm working." Work in a tmux session was never lost (it runs on the machine), but
 * the page ended in "[x] disconnected" and stayed there.
 *
 * The stand-in terminal models the part of xterm's contract that matters here: `write(data, cb)` queues, the data
 * is parsed later, a query in it is answered synchronously through `onData` while it is parsed, and `cb` runs once
 * that write has been parsed.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { TERMINAL_OPEN_JS } from "../src/http/terminal-client.js";

const DA1_QUERY = "\u001b[c";
const DA1_ANSWER = "\u001b[?1;2c";
/** A full reset (RIS), written into the terminal so it stays in order with queued output. */
const RESET = "\u001bc";

class FakeTerm {
  cols = 80;
  rows = 24;
  /** What was written, in order. */
  written: string[] = [];
  disposed = false;
  private queue: Array<{ data: string; cb?: () => void }> = [];
  private dataListeners: Array<(d: string) => void> = [];
  loadAddon(): void {}
  open(): void {}
  onData(fn: (d: string) => void): void {
    this.dataListeners.push(fn);
  }
  write(data: string, cb?: () => void): void {
    this.queue.push(cb ? { data, cb } : { data });
  }
  dispose(): void {
    this.disposed = true;
  }
  /** Parse everything queued, in order: answer each device-attributes query, then run that write's callback. */
  parse(): void {
    while (this.queue.length > 0) {
      const w = this.queue.shift()!;
      this.written.push(w.data);
      if (w.data.includes(DA1_QUERY)) this.emit(DA1_ANSWER);
      w.cb?.();
    }
  }
  /** The operator types (or the terminal answers): xterm's data event. */
  emit(d: string): void {
    for (const fn of this.dataListeners) fn(d);
  }
}

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 1;
  sent: string[] = [];
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(d: string): void {
    this.sent.push(d);
  }
  closedWith: number | undefined;
  close(code?: number): void {
    this.closedWith = code;
    this.drop();
  }
  /** A frame from the broker. */
  receive(frame: object): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  /** The connection goes away (a network break, a proxy closing its streams, the service restarting). */
  drop(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  /** The dial itself fails: the browser reports an error, then the close. */
  fail(): void {
    this.onerror?.();
    this.drop();
  }
  frames(): Array<{ t: string; d?: string }> {
    return this.sent.map((s) => JSON.parse(s) as { t: string; d?: string });
  }
  /** What reached the machine as input. */
  inputs(): string[] {
    return this.frames().filter((f) => f.t === "i").map((f) => f.d ?? "");
  }
}

interface Opened {
  term: FakeTerm;
  /** The newest socket. */
  ws: () => FakeSocket;
  statuses: Array<[string, string]>;
  ids: string[];
  handle: { close: () => void; ws: unknown };
}

/** What the signed-out probe answers; a number is an HTTP status, "unreachable" a failed request, "held" no answer until {@link answerHeldProbe}. */
let probeAnswer: number | "unreachable" | "held" = 404;
let answerHeldProbe: (status: number) => void = () => undefined;
const probes: Array<{ url: string; init: { credentials?: string } }> = [];

function open(url = "ws://x/terminal/m"): Opened {
  const w = window as unknown as Record<string, unknown>;
  FakeSocket.all = [];
  probes.length = 0;
  probeAnswer = 404;
  let term!: FakeTerm;
  w["Terminal"] = function () { term = new FakeTerm(); return term; };
  w["FitAddon"] = { FitAddon: function () { return { fit: () => undefined }; } };
  w["WebSocket"] = FakeSocket;
  w["ResizeObserver"] = undefined;
  w["fetch"] = (u: string, init: { credentials?: string }) => {
    probes.push({ url: u, init });
    if (probeAnswer === "held") return new Promise((resolve) => (answerHeldProbe = (status) => resolve({ status })));
    return probeAnswer === "unreachable" ? Promise.reject(new Error("offline")) : Promise.resolve({ status: probeAnswer });
  };
  window.eval(`
    function pantheonLoadAddons() { return 'gpu'; }
    function pantheonWireClipboard() {}
    var PANTHEON_SOFTWARE_NOTE = '';
    ${TERMINAL_OPEN_JS}
    window.__open = pantheonOpenTerminal;
  `);
  const statuses: Array<[string, string]> = [];
  const ids: string[] = [];
  const openTerminal = w["__open"] as (host: HTMLElement, url: string, hooks: object) => Opened["handle"];
  const handle = openTerminal(document.createElement("div"), url, {
    label: "m",
    status: (s: string, t: string) => void statuses.push([s, t]),
    onReady: (id: string) => void ids.push(id)
  });
  handles.push(handle);
  return { term, ws: () => FakeSocket.all[FakeSocket.all.length - 1]!, statuses, ids, handle };
}

/** Every terminal a test opened is closed after it: an open one listens for the window's focus. */
const handles: Array<Opened["handle"]> = [];
afterEach(() => {
  for (const h of handles.splice(0)) h.close();
});

describe("a replayed scrollback is shown, never answered (BUGS #96)", () => {
  let term: FakeTerm;
  let ws: FakeSocket;
  beforeEach(() => {
    const o = open();
    term = o.term;
    ws = o.ws();
    ws.receive({ t: "ready", id: "t1", pos: 0 });
  });

  it("answers a query in LIVE output: tmux needs its answers when a client attaches", () => {
    ws.receive({ t: "o", d: DA1_QUERY });
    term.parse();
    expect(ws.inputs()).toEqual([DA1_ANSWER]);
  });

  it("does not send the terminal's answers to queries in a replay", () => {
    ws.receive({ t: "o", d: "$ ls" + DA1_QUERY, replay: true });
    term.parse();
    expect(term.written).toEqual(["$ ls" + DA1_QUERY]); // drawn, with no reset in front of it
    expect(ws.inputs()).toEqual([]);
  });

  it("sends what the operator types once the replay has been parsed", () => {
    ws.receive({ t: "o", d: DA1_QUERY, replay: true });
    term.parse();
    term.emit("ls\r");
    expect(ws.inputs()).toEqual(["ls\r"]);
  });

  it("answers live output that is queued behind a replay", () => {
    ws.receive({ t: "o", d: DA1_QUERY, replay: true });
    ws.receive({ t: "o", d: DA1_QUERY });
    term.parse();
    expect(ws.inputs()).toEqual([DA1_ANSWER]);
  });

  it("does not answer queries in output it missed while it was away, and asks for no repaint (review R1-2)", () => {
    const before = ws.frames().length;
    ws.receive({ t: "o", d: "$ ls" + DA1_QUERY, missed: true });
    term.parse();
    expect(term.written).toEqual(["$ ls" + DA1_QUERY]); // drawn
    expect(ws.frames().slice(before)).toEqual([]); // neither an answer nor a size frame
    term.emit("x");
    expect(ws.inputs()).toEqual(["x"]);
  });

  it("stays silent until every queued replay has been parsed", () => {
    ws.receive({ t: "o", d: DA1_QUERY, replay: true });
    ws.receive({ t: "o", d: DA1_QUERY, replay: true });
    term.parse();
    expect(ws.inputs()).toEqual([]);
    term.emit("x");
    expect(ws.inputs()).toEqual(["x"]);
  });
});

describe("a dropped connection is reconnected (BUGS #99)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  /** Let `ms` pass, with the probe's promise settling on the way. */
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const dials = () => FakeSocket.all.length;

  /** A terminal that connected as `t1`, drew "hello" and then lost its connection. */
  function dropped(url?: string): Opened {
    const o = open(url);
    o.ws().receive({ t: "ready", id: "t1", pos: 0 });
    o.ws().receive({ t: "o", d: "hello" });
    o.term.parse();
    o.ws().drop();
    return o;
  }

  it("says so, waits a second, and dials again with the terminal's id and the output it already has", async () => {
    const o = dropped("ws://x/terminal/m?tmux=a");
    expect(o.statuses.at(-1)).toEqual(["loading", "[~] connection lost — reconnecting (try 1)…"]);
    await pass(999);
    expect(dials()).toBe(1);
    await pass(1);
    expect(dials()).toBe(2);
    expect(o.ws().url).toBe("ws://x/terminal/m?tmux=a&session=t1&from=5");
  });

  it("replaces a session id that was in the address it was opened with", async () => {
    const o = dropped("wss://x/terminal/m?shell=1&session=old");
    await pass(1000);
    expect(o.ws().url).toBe("wss://x/terminal/m?shell=1&session=t1&from=5");
  });

  it("keeps the screen when it is back on the same terminal, tells the host and the PTY, and says reconnected", async () => {
    const o = dropped();
    await pass(1000);
    o.ws().receive({ t: "ready", id: "t1", pos: 5 });
    o.ws().receive({ t: "o", d: " world" });
    o.term.parse();
    expect(o.term.written).toEqual(["hello", " world"]);
    expect(o.statuses.at(-1)).toEqual(["connected", "[✓] reconnected to m"]);
    expect(o.ids).toEqual(["t1", "t1"]);
    expect(o.ws().frames()).toContainEqual({ t: "r", c: 80, r: 24 });
    expect(o.handle.ws).toBe(o.ws());
  });

  it("starts from a clean screen when another terminal answers (the old one ended; tmux redraws everything)", async () => {
    const o = dropped();
    await pass(1000);
    o.ws().receive({ t: "ready", id: "t2", pos: 0 });
    o.ws().receive({ t: "o", d: "fresh" });
    o.term.parse();
    expect(o.term.written).toEqual(["hello", RESET, "fresh"]);
    o.ws().drop();
    await pass(1000);
    expect(o.ws().url).toBe("ws://x/terminal/m?session=t2&from=5");
  });

  // Review R1-1: a reset here lost what tmux had set at attach (alternate screen, bracketed paste) while tmux
  // still believed them set, so a pasted line break reached the shell as Enter. The terminal is NOT reset; the
  // remote is made to repaint instead (a size change and back), which is what puts the screen right.
  it("draws a replay without resetting the terminal, and makes the remote repaint", async () => {
    const o = dropped();
    await pass(1000);
    o.ws().receive({ t: "ready", id: "t1", pos: 2 });
    const before = o.ws().frames().length;
    o.ws().receive({ t: "o", d: "llo and much more", replay: true });
    o.term.parse();
    expect(o.term.written).toEqual(["hello", "llo and much more"]);
    expect(o.ws().frames().slice(before)).toEqual([{ t: "r", c: 80, r: 23 }, { t: "r", c: 80, r: 24 }]);
    o.ws().drop();
    await pass(1000);
    expect(o.ws().url).toBe("ws://x/terminal/m?session=t1&from=19"); // 2 + 17
  });

  it("backs off 1, 2, 4, 8, 16 and then 30 seconds, numbering its tries, and starts over after a success", async () => {
    const o = dropped();
    for (const [i, seconds] of [1, 2, 4, 8, 16, 30, 30].entries()) {
      expect(o.statuses.at(-1)).toEqual(["loading", `[~] connection lost — reconnecting (try ${i + 1})…`]);
      const before = dials();
      await pass(seconds * 1000 - 1);
      expect(dials()).toBe(before);
      await pass(1);
      expect(dials()).toBe(before + 1);
      o.ws().fail();
    }
    await pass(30_000);
    o.ws().receive({ t: "ready", id: "t1", pos: 5 });
    o.ws().drop();
    expect(o.statuses.at(-1)).toEqual(["loading", "[~] connection lost — reconnecting (try 1)…"]);
    const before = dials();
    await pass(1000);
    expect(dials()).toBe(before + 1);
  });

  it("sends nothing while it is disconnected, and what is typed afterwards to the new connection", async () => {
    const o = dropped();
    const first = o.ws();
    o.term.emit("lost");
    await pass(1000);
    o.ws().receive({ t: "ready", id: "t1", pos: 5 });
    o.term.emit("kept");
    expect(first.inputs()).toEqual([]);
    expect(o.ws().inputs()).toEqual(["kept"]);
  });

  it("ignores what an abandoned connection still reports", async () => {
    const o = dropped();
    const first = o.ws();
    await pass(1000);
    o.ws().receive({ t: "ready", id: "t1", pos: 5 });
    first.onclose?.();
    first.onmessage?.({ data: JSON.stringify({ t: "o", d: "stale" }) });
    await pass(60_000);
    expect(dials()).toBe(2);
    o.term.parse();
    expect(o.term.written).toEqual(["hello"]);
  });

  it.each([401, 403])("stops and says so when the operator is signed out (the probe answers %s)", async (status) => {
    const o = dropped("wss://x/terminal/m?tmux=a");
    probeAnswer = status;
    await pass(120_000);
    expect(dials()).toBe(1);
    expect(probes).toEqual([{ url: "https://x/terminal/m", init: expect.objectContaining({ credentials: "same-origin" }) }]);
    expect(o.statuses.at(-1)).toEqual(["error", "[!] signed out — sign in again, then reload this page"]);
  });

  it("keeps trying while the service cannot be reached at all", async () => {
    const o = dropped();
    probeAnswer = "unreachable";
    await pass(1000);
    expect(dials()).toBe(2);
    expect(o.statuses.at(-1)![0]).toBe("loading");
  });

  it("does not reconnect a terminal that ended (the shell exited)", async () => {
    const o = open();
    o.ws().receive({ t: "ready", id: "t1", pos: 0 });
    o.ws().receive({ t: "x" });
    o.ws().drop();
    await pass(120_000);
    expect(dials()).toBe(1);
    expect(o.statuses.at(-1)).toEqual(["disconnected", "[x] disconnected — close tab to dismiss"]);
  });

  it("does not reconnect after the service refused with an error frame, and keeps the reason on screen", async () => {
    const o = open();
    o.ws().receive({ t: "ready", id: "t1", pos: 0 });
    o.ws().receive({ t: "e", m: "dev machine 'm' is disabled" });
    o.ws().drop();
    await pass(120_000);
    expect(dials()).toBe(1);
    expect(o.statuses.at(-1)).toEqual(["error", "[!] dev machine 'm' is disabled"]);
  });

  it("stops for good when a reconnect is refused with an error frame", async () => {
    const o = dropped();
    await pass(1000);
    o.ws().receive({ t: "e", m: "terminal open failed" });
    o.ws().drop();
    await pass(120_000);
    expect(dials()).toBe(2);
    expect(o.statuses.at(-1)).toEqual(["error", "[!] terminal open failed"]);
  });

  it("does not reconnect a terminal that never connected", async () => {
    const o = open();
    o.ws().fail();
    await pass(120_000);
    expect(dials()).toBe(1);
    expect(o.statuses.at(-1)).toEqual(["error", "[!] connection failed"]);
  });

  it("does not reconnect once the host closed it, and closing ends the terminal on the service", async () => {
    const o = open();
    o.ws().receive({ t: "ready", id: "t1", pos: 0 });
    o.handle.close();
    await pass(120_000);
    expect(dials()).toBe(1);
    expect(o.ws().frames()).toContainEqual({ t: "c" });
    expect(o.term.disposed).toBe(true);
  });

  it("a host that closes it while the signed-out check is still out never dials", async () => {
    const o = dropped();
    probeAnswer = "held";
    await pass(1000);
    expect(probes).toHaveLength(1);
    o.handle.close();
    answerHeldProbe(404);
    await pass(120_000);
    expect(dials()).toBe(1);
  });

  it("a host that closes it while it waits to reconnect cancels the dial", async () => {
    const o = dropped();
    o.handle.close();
    await pass(120_000);
    expect(dials()).toBe(1);
  });
});

// Karl, 2026-12-07: "I'll click off to another screen while you are working and I'll come back to this browser and
// the terminal will no longer respond and I won't even have the connection lost."
describe("a connection that died without saying so is noticed (BUGS #99)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const dials = () => FakeSocket.all.length;
  const probesSent = (ws: FakeSocket) => ws.frames().filter((f) => f.t === "p").length;

  /** Connected to a service that sends a heartbeat every 15 seconds. */
  function live(): Opened {
    const o = open();
    o.ws().receive({ t: "ready", id: "t1", pos: 0, hb: 15000 });
    return o;
  }

  it("treats 45 seconds of silence as a lost connection: says so, lets go of the socket, dials again", async () => {
    const o = live();
    const first = o.ws();
    await pass(44_999);
    expect(dials()).toBe(1);
    expect(o.statuses.at(-1)![0]).toBe("connected");
    await pass(1);
    expect(o.statuses.at(-1)).toEqual(["loading", "[~] connection lost — reconnecting (try 1)…"]);
    expect(first.closedWith).toBe(4001);
    await pass(1000);
    expect(dials()).toBe(2);
    expect(o.ws().url).toBe("ws://x/terminal/m?session=t1&from=0");
  });

  it("gives up on a redial that never answers, and dials again", async () => {
    const o = live();
    o.ws().drop();
    await pass(1000);
    expect(dials()).toBe(2); // this one connects and then says nothing at all
    await pass(44_999);
    expect(dials()).toBe(2);
    await pass(1);
    expect(o.ws().closedWith).toBe(4001);
    expect(o.statuses.at(-1)).toEqual(["loading", "[~] connection lost — reconnecting (try 2)…"]);
    await pass(2000);
    expect(dials()).toBe(3);
  });

  it("stays connected for as long as anything arrives", async () => {
    const o = live();
    for (let i = 0; i < 20; i++) {
      await pass(15_000);
      o.ws().receive(i % 2 === 0 ? { t: "h" } : { t: "o", d: "." });
    }
    expect(dials()).toBe(1);
    expect(o.statuses.at(-1)![0]).toBe("connected");
  });

  it("does not judge silence from a service that announced no heartbeat", async () => {
    const o = open();
    o.ws().receive({ t: "ready", id: "t1", pos: 0 });
    await pass(600_000);
    window.dispatchEvent(new Event("focus"));
    await pass(600_000);
    expect(dials()).toBe(1);
    expect(probesSent(o.ws())).toBe(0);
  });

  it.each([
    ["the window gets the focus back", () => window.dispatchEvent(new Event("focus"))],
    ["the tab becomes visible again", () => document.dispatchEvent(new Event("visibilitychange"))],
    ["the browser comes back online", () => window.dispatchEvent(new Event("online"))]
  ])("asks the service whether it is still there when %s, and reconnects after 5 seconds without an answer", async (_when, comeBack) => {
    const o = live();
    await pass(10_000);
    comeBack();
    expect(probesSent(o.ws())).toBe(1);
    await pass(4_999);
    expect(dials()).toBe(1);
    await pass(1);
    expect(o.statuses.at(-1)).toEqual(["loading", "[~] connection lost — reconnecting (try 1)…"]);
    await pass(1000);
    expect(dials()).toBe(2);
  });

  it("an answer to the question settles it", async () => {
    const o = live();
    window.dispatchEvent(new Event("focus"));
    await pass(1000);
    o.ws().receive({ t: "h" });
    await pass(30_000);
    o.ws().receive({ t: "h" });
    await pass(14_000);
    expect(dials()).toBe(1);
    expect(o.statuses.at(-1)![0]).toBe("connected");
  });

  it("asks when the operator types into a terminal that has been quiet, and not on every key", async () => {
    const o = live();
    await pass(3000);
    o.term.emit("l");
    o.term.emit("s");
    expect(o.ws().inputs()).toEqual(["l", "s"]);
    expect(probesSent(o.ws())).toBe(1);
    await pass(5000);
    expect(o.statuses.at(-1)).toEqual(["loading", "[~] connection lost — reconnecting (try 1)…"]);
  });

  it("does not ask while output is flowing", async () => {
    const o = live();
    await pass(3000);
    o.ws().receive({ t: "o", d: "x" });
    o.term.emit("l");
    expect(probesSent(o.ws())).toBe(0);
  });

  it("dials at once when the operator comes back while it is waiting to retry", async () => {
    const o = live();
    o.ws().drop();
    await pass(1000);
    o.ws().fail();
    await pass(2000);
    o.ws().fail();
    expect(o.statuses.at(-1)).toEqual(["loading", "[~] connection lost — reconnecting (try 3)…"]);
    const before = dials();
    window.dispatchEvent(new Event("focus"));
    await pass(0);
    expect(dials()).toBe(before + 1);
    await pass(40_000);
    expect(dials()).toBe(before + 1); // the timer it replaced does not dial a second time
  });

  it("a terminal the host closed no longer listens or asks", async () => {
    const o = live();
    const ws = o.ws();
    o.handle.close();
    const sent = ws.sent.length;
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await pass(600_000);
    expect(ws.sent.length).toBe(sent);
    expect(dials()).toBe(1);
  });
});
