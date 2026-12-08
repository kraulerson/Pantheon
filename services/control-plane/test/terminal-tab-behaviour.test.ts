// @vitest-environment jsdom
/**
 * The standalone terminal page, run: its inline script against a stand-in terminal and socket.
 *
 * Until BUGS #99 this page carried its own copy of the socket wiring, so a fix to the shared bootstrap
 * (`pantheonOpenTerminal`) did not reach it. It now goes through the bootstrap: it reconnects a dropped connection
 * and never answers a replayed scrollback (BUGS #96).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderTerminalTab } from "../src/http/terminal-tab.js";

const DA1_QUERY = "\u001b[c";

class FakeTerm {
  cols = 80;
  rows = 24;
  static last: FakeTerm;
  private queue: Array<{ data: string; cb?: () => void }> = [];
  private dataListeners: Array<(d: string) => void> = [];
  parser = { registerCsiHandler: () => ({ dispose: () => undefined }), registerEscHandler: () => ({ dispose: () => undefined }) };
  constructor() {
    FakeTerm.last = this;
  }
  loadAddon(): void {}
  open(): void {}
  attachCustomKeyEventHandler(): void {}
  attachCustomWheelEventHandler(): void {}
  onData(fn: (d: string) => void): void {
    this.dataListeners.push(fn);
  }
  onResize(): void {}
  write(data: string, cb?: () => void): void {
    this.queue.push(cb ? { data, cb } : { data });
  }
  /** Parse what is queued: a device-attributes query is answered while it is parsed, as xterm does. */
  parse(): void {
    while (this.queue.length > 0) {
      const w = this.queue.shift()!;
      if (w.data.includes(DA1_QUERY)) for (const fn of this.dataListeners) fn("\u001b[?1;2c");
      w.cb?.();
    }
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
  close(): void {}
  receive(frame: object): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  drop(): void {
    this.readyState = 3;
    this.onclose?.();
  }
  inputs(): string[] {
    return this.sent.map((s) => JSON.parse(s) as { t: string; d?: string }).filter((f) => f.t === "i").map((f) => f.d ?? "");
  }
}

/** Put the page's body in the document and run its inline script. */
function boot(): void {
  const html = renderTerminalTab({ logicalName: "mac-studio", user: "karl", host: "192.168.1.192", port: 22, hasMachines: true });
  const body = /<body>([\s\S]*)<\/body>/.exec(html)![1]!;
  const inline = [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  expect(inline).toHaveLength(1);
  document.body.innerHTML = body.replace(/<script[\s\S]*?<\/script>/g, "");
  const w = window as unknown as Record<string, unknown>;
  FakeSocket.all = [];
  w["Terminal"] = FakeTerm;
  w["FitAddon"] = { FitAddon: function () { return { fit: () => undefined }; } };
  w["WebSocket"] = FakeSocket;
  w["ResizeObserver"] = undefined;
  w["fetch"] = () => Promise.resolve({ status: 404 });
  window.eval(inline[0]!);
}

/** The one status element that is shown. */
function shown(): { state: string | null; text: string } {
  const visible = [...document.querySelectorAll<HTMLElement>("[id^='state-']")].filter((el) => !el.hidden);
  expect(visible).toHaveLength(1);
  return { state: visible[0]!.getAttribute("data-state"), text: (visible[0]!.textContent ?? "").replace(/\s+/g, " ").trim() };
}

describe("the standalone terminal page uses the shared terminal bootstrap", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    boot();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("dials the machine's terminal address and says it is connecting", () => {
    expect(FakeSocket.all.map((s) => s.url)).toEqual(["ws://localhost:3000/terminal/mac-studio"]);
    expect(shown().state).toBe("loading");
    expect(shown().text).toMatch(/^\[~\] Connecting to mac-studio/);
  });

  it("says connected, in text with its glyph, once the service is ready", () => {
    FakeSocket.all[0]!.receive({ t: "ready", id: "t1", pos: 0 });
    expect(shown().state).toBe("connected");
    expect(shown().text).toMatch(/^\[✓\] connected to mac-studio/);
  });

  it("shows the service's reason on a refusal", () => {
    FakeSocket.all[0]!.receive({ t: "e", m: "dev machine 'mac-studio' is disabled" });
    expect(shown()).toEqual({ state: "error", text: "[!] dev machine 'mac-studio' is disabled" });
  });

  it("does not answer the queries in a replayed scrollback (BUGS #96)", () => {
    const ws = FakeSocket.all[0]!;
    ws.receive({ t: "ready", id: "t1", pos: 0 });
    ws.receive({ t: "o", d: DA1_QUERY, replay: true });
    FakeTerm.last.parse();
    expect(ws.inputs()).toEqual([]);
  });

  it("reconnects a dropped connection and says so (BUGS #99)", async () => {
    FakeSocket.all[0]!.receive({ t: "ready", id: "t1", pos: 0 });
    FakeSocket.all[0]!.drop();
    expect(shown()).toEqual({ state: "loading", text: "[~] connection lost — reconnecting (try 1)…" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all.map((s) => s.url)).toEqual([
      "ws://localhost:3000/terminal/mac-studio",
      "ws://localhost:3000/terminal/mac-studio?session=t1&from=0"
    ]);
    FakeSocket.all[1]!.receive({ t: "ready", id: "t1", pos: 0 });
    expect(shown().state).toBe("connected");
    expect(shown().text).toMatch(/^\[✓\] reconnected to mac-studio/);
  });
});
