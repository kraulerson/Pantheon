/**
 * Terminal WebSocket route — Task #16(c) integration via `@fastify/websocket`'s `injectWS` (a real
 * in-process WebSocket, fake SSH session — no network). Verifies the ws⇄gateway wiring: ready frame,
 * input → PTY, PTY output → client, and the fail-closed error frame for an unprovisioned machine.
 *
 * NB: the message listener is attached via injectWS's `onInit` so the route's proactive ready/error
 * frame (sent on connect) is not lost to the in-process open race.
 */

import { describe, it, expect, afterEach, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { registerTerminalRoute, type TerminalRouteDeps } from "../src/http/routes/terminal.js";
import { TerminalRegistry } from "../src/devmachine/terminal-gateway.js";
import { SqliteRegistry } from "../src/registry/sqlite-repository.js";
import { RegistryService } from "../src/registry/service.js";
import { SshConnectionError, connectTerminal, type TerminalSession } from "../src/devmachine/connection.js";
import { FileKeyCustody } from "../src/devmachine/custody.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteConsoleStore, type SubmitLogInsert, type SubmitLogRow } from "../src/console/store.js";
import type { PollerLogger } from "../src/console/poller.js";

/** A logger that keeps the test output clean: the failed-open warn lines (triage 14) are asserted where they matter. */
const QUIET: PollerLogger = { info: () => {}, warn: () => {}, error: () => {} };

function fakeSession(): TerminalSession & { emitData: (s: string) => void; writes: string[] } {
  let dataCb: (c: Buffer) => void = () => {};
  const writes: string[] = [];
  return {
    writes,
    write: (s) => writes.push(s),
    onData: (cb) => (dataCb = cb),
    onClose: () => {},
    resize: () => {},
    close: () => {},
    emitData: (s) => dataCb(Buffer.from(s))
  };
}

/** A session that can produce output and whose close() ends it (its onClose fires), as a real SSH stream does (BUGS #100). */
type EndableSession = TerminalSession & { closed: boolean; emitData: (s: string) => void };
function endableSession(): EndableSession {
  let dataCb: (c: Buffer) => void = () => {};
  const closeCbs: Array<() => void> = [];
  const s: EndableSession = {
    closed: false,
    write: () => {},
    onData: (cb) => (dataCb = cb),
    onClose: (cb) => void closeCbs.push(cb),
    resize: () => {},
    close: () => {
      if (s.closed) return;
      s.closed = true;
      closeCbs.forEach((cb) => cb());
    },
    emitData: (d) => dataCb(Buffer.from(d))
  };
  return s;
}

function provisionedRegistry(provisioned = true): RegistryService {
  const svc = new RegistryService(new SqliteRegistry(":memory:"));
  const m = svc.createDevMachine({ logicalName: "mac-studio", host: "192.168.1.192", user: "karl", enabled: true });
  if (provisioned) svc.markProvisioned(m.id, "harness");
  return svc;
}

/** A frame queue attached via onInit so proactive server frames are never missed. */
function frameQueue() {
  const q: Array<Record<string, unknown>> = [];
  const waiters: Array<(m: Record<string, unknown>) => void> = [];
  const push = (raw: unknown) => {
    const msg = JSON.parse(String(raw)) as Record<string, unknown>;
    const w = waiters.shift();
    if (w) w(msg);
    else q.push(msg);
  };
  const next = () =>
    new Promise<Record<string, unknown>>((res) => {
      const m = q.shift();
      if (m) res(m);
      else waiters.push(res);
    });
  return { push, next };
}

async function waitFor(pred: () => boolean, ms = 1000): Promise<void> {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error("waitFor timeout");
    await new Promise((r) => setTimeout(r, 5));
  }
}

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("terminal WebSocket route", () => {
  it("opens a terminal, sends a ready frame, pipes input and output", async () => {
    const registry = provisionedRegistry(true);
    const terminals = new TerminalRegistry();
    let session: ReturnType<typeof fakeSession> | undefined;
    const connect = vi.fn(async () => (session = fakeSession()));

    app = Fastify();
    await registerTerminalRoute(app, { registry, terminals, connect, log: QUIET });
    await app.ready();

    const q = frameQueue();
    const client = await app.injectWS("/terminal/mac-studio", {}, { onInit: (ws) => ws.on("message", q.push) });

    const ready = await q.next();
    expect(ready["t"]).toBe("ready");
    expect(typeof ready["id"]).toBe("string");

    client.send(JSON.stringify({ t: "i", d: "ls -la\n" }));
    await waitFor(() => !!session && session.writes.includes("ls -la\n"));

    session!.emitData("total 0\n");
    const out = await q.next();
    expect(out).toEqual({ t: "o", d: "total 0\n" });

    client.close();
  });

  it("sends a fail-closed error frame for an unprovisioned machine (no connect)", async () => {
    const registry = provisionedRegistry(false); // not provisioned
    const connect = vi.fn(async () => fakeSession());

    app = Fastify();
    await registerTerminalRoute(app, { registry, terminals: new TerminalRegistry(), connect, log: QUIET });
    await app.ready();

    const q = frameQueue();
    const client = await app.injectWS("/terminal/mac-studio", {}, { onInit: (ws) => ws.on("message", q.push) });
    const msg = await q.next();
    expect(msg["t"]).toBe("e");
    expect(String(msg["m"])).toMatch(/not provisioned/i);
    expect(connect).not.toHaveBeenCalled();
    client.close();
  });
});

describe("terminal WebSocket route — the browser leaves while the SSH dial is in flight (BUGS #49)", () => {
  /** A session whose close() ends it, as a real one does, and a dial that takes `dialMs`. */
  function slowDial(dialMs: number) {
    const sessions: Array<TerminalSession & { closed: boolean }> = [];
    const connect = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, dialMs));
      const closeCbs: Array<() => void> = [];
      const session: TerminalSession & { closed: boolean } = {
        closed: false,
        write: () => {},
        onData: () => {},
        onClose: (cb) => void closeCbs.push(cb),
        resize: () => {},
        close() {
          if (this.closed) return;
          this.closed = true;
          closeCbs.forEach((cb) => cb());
        }
      };
      sessions.push(session);
      return session;
    });
    return { sessions, connect };
  }

  for (const [name, leave] of [
    ["the connection is dropped (a reload)", (ws: { terminate(): void }) => ws.terminate()],
    ["the WebSocket is closed without a close frame", (ws: { close(code?: number): void }) => ws.close(1001)],
    [
      "the tab is closed (a close frame, then the socket)",
      (ws: { send(d: string): void; close(): void }) => {
        ws.send(JSON.stringify({ t: "c" }));
        ws.close();
      }
    ]
  ] as const) {
    it(`ends the SSH session and keeps nothing registered when ${name}`, async () => {
      const terminals = new TerminalRegistry();
      const { sessions, connect } = slowDial(150);
      app = Fastify();
      await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals, connect, log: QUIET });
      await app.ready();

      const client = await app.injectWS("/terminal/mac-studio");
      await waitFor(() => connect.mock.calls.length === 1);
      (leave as (ws: unknown) => void)(client); // the page still shows "Connecting…"
      await waitFor(() => sessions.length === 1); // the dial completes after the browser has gone
      await waitFor(() => sessions[0]!.closed, 500);
      expect(terminals.size).toBe(0);
    });
  }

  for (const url of [
    "/terminal/mac-studio?tmux=pantheon",
    "/terminal/mac-studio?tmux=pantheon&session=00000000-0000-4000-8000-000000000000", // a stale id: a new dial
    "/terminal/mac-studio?shell=1"
  ]) {
    it(`ends the SSH session, keeps nothing registered and logs it, on a URL the console uses: ${url}`, async () => {
      const terminals = new TerminalRegistry();
      const { sessions, connect } = slowDial(150);
      const warns: Array<Record<string, unknown>> = [];
      const log: PollerLogger = { info: () => {}, warn: (obj) => void warns.push(obj), error: () => {} };
      app = Fastify();
      await registerTerminalRoute(app, {
        registry: provisionedRegistry(true),
        terminals,
        connect,
        log,
        projectsRootFor: () => "/Users/karl/Projects",
        consoleStore: new SqliteConsoleStore()
      });
      await app.ready();

      const client = await app.injectWS(url);
      await waitFor(() => connect.mock.calls.length === 1);
      client.terminate();
      await waitFor(() => sessions.length === 1);
      await waitFor(() => sessions[0]!.closed, 500);
      expect(terminals.size).toBe(0);
      const abandoned = warns.filter((w) => w["event"] === "terminal.open_abandoned");
      expect(abandoned).toHaveLength(1);
      expect(abandoned[0]).toMatchObject({ machine: "mac-studio", shell: url.includes("shell=1") });
      expect(typeof abandoned[0]!["correlationId"]).toBe("string");
    });
  }

  it("a browser that stays gets its terminal as before", async () => {
    const terminals = new TerminalRegistry();
    const { sessions, connect } = slowDial(50);
    app = Fastify();
    await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals, connect, log: QUIET });
    await app.ready();
    const q = frameQueue();
    const client = await app.injectWS("/terminal/mac-studio", {}, { onInit: (ws) => ws.on("message", q.push) });
    expect((await q.next())["t"]).toBe("ready");
    expect(sessions[0]!.closed).toBe(false);
    expect(terminals.size).toBe(1);
    client.close();
  });
});

describe("terminal WebSocket route — non-upgrade methods", () => {
  it("HEAD /terminal/:name is a 404 like any method the route does not serve — Fastify's automatic HEAD route must not run the WebSocket handler (BUGS #80)", async () => {
    const connect = vi.fn(async () => fakeSession());
    app = Fastify();
    await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals: new TerminalRegistry(), connect, log: QUIET });
    await app.ready();
    const res = await app.inject({ method: "HEAD", url: "/terminal/mac-studio" });
    expect(res.statusCode).toBe(404);
    expect(connect).not.toHaveBeenCalled();
  });
});

describe("terminal WebSocket route — tmux attach (M1 task 1)", () => {
  /** Open a socket against a provisioned registry; return the first proactive frame. */
  async function firstFrame(url: string, connect: ReturnType<typeof vi.fn>): Promise<Record<string, unknown>> {
    app = Fastify();
    await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals: new TerminalRegistry(), connect: connect as never, log: QUIET });
    await app.ready();
    const q = frameQueue();
    const client = await app.injectWS(url, {}, { onInit: (ws) => ws.on("message", q.push) });
    const first = await q.next();
    client.close();
    return first;
  }

  it("?tmux=<name> opens the terminal ATTACHED to that exact session (attach command handed to connect)", async () => {
    const connect = vi.fn(async () => fakeSession());
    const first = await firstFrame("/terminal/mac-studio?tmux=pantheon", connect);
    expect(first["t"]).toBe("ready");
    expect(connect).toHaveBeenCalledTimes(1);
    expect(String(connect.mock.calls[0]?.[2])).toMatch(/tmux attach-session -t '=pantheon'$/);
  });

  it("?tmux=<name>&create=1 uses attach-or-create (new session)", async () => {
    const connect = vi.fn(async () => fakeSession());
    const first = await firstFrame("/terminal/mac-studio?tmux=solo&create=1", connect);
    expect(first["t"]).toBe("ready");
    expect(String(connect.mock.calls[0]?.[2])).toMatch(/tmux new-session -A -s 'solo'$/);
  });

  it("without ?tmux the plain login shell is opened (no remote command)", async () => {
    const connect = vi.fn(async () => fakeSession());
    await firstFrame("/terminal/mac-studio", connect);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect.mock.calls[0]?.[2]).toBeUndefined();
  });

  it("a tmux name with shell metacharacters is refused BEFORE any SSH connect (labeled error frame)", async () => {
    const connect = vi.fn(async () => fakeSession());
    const first = await firstFrame("/terminal/mac-studio?tmux=" + encodeURIComponent("x;id"), connect);
    expect(first["t"]).toBe("e");
    expect(String(first["m"])).toMatch(/session name/i);
    expect(connect).not.toHaveBeenCalled();
  });
});

describe("terminal WebSocket route — audit remediation (2026-08-25)", () => {
  it("a repeated ?tmux key (array) is refused before any dial", async () => {
    const connect = vi.fn(async () => fakeSession());
    app = Fastify();
    await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals: new TerminalRegistry(), connect: connect as never, log: QUIET });
    await app.ready();
    const q = frameQueue();
    const client = await app.injectWS("/terminal/mac-studio?tmux=a&tmux=b", {}, { onInit: (ws) => ws.on("message", q.push) });
    const first = await q.next();
    client.close();
    expect(first["t"]).toBe("e");
    expect(connect).not.toHaveBeenCalled();
  });

  it("?session=<id> reattach is refused with a labeled error when the id belongs to another machine or target (no silent swap)", async () => {
    const registry = provisionedRegistry(true);
    const other = registry.createDevMachine({ logicalName: "linux-box", host: "192.168.1.202", user: "karl", enabled: true });
    registry.markProvisioned(other.id, "harness");
    const terminals = new TerminalRegistry();
    const connect = vi.fn(async () => fakeSession());
    app = Fastify();
    await registerTerminalRoute(app, { registry, terminals, connect, log: QUIET });
    await app.ready();

    const q1 = frameQueue();
    const c1 = await app.injectWS("/terminal/mac-studio", {}, { onInit: (ws) => ws.on("message", q1.push) });
    const ready = await q1.next();
    const id = String(ready["id"]);
    c1.close();

    // Same id presented for a DIFFERENT machine → error frame, no new dial.
    const q2 = frameQueue();
    const c2 = await app.injectWS(`/terminal/linux-box?session=${id}`, {}, { onInit: (ws) => ws.on("message", q2.push) });
    const m2 = await q2.next();
    c2.close();
    expect(m2["t"]).toBe("e");
    expect(String(m2["m"])).toMatch(/does not belong/i);

    // Same id, same machine, but a tmux target it was not opened with → error frame too.
    const q3 = frameQueue();
    const c3 = await app.injectWS(`/terminal/mac-studio?session=${id}&tmux=pantheon`, {}, { onInit: (ws) => ws.on("message", q3.push) });
    const m3 = await q3.next();
    c3.close();
    expect(m3["t"]).toBe("e");

    // Same id, same machine, same (plain-shell) target → reattaches, still one dial in total.
    const q4 = frameQueue();
    const c4 = await app.injectWS(`/terminal/mac-studio?session=${id}`, {}, { onInit: (ws) => ws.on("message", q4.push) });
    const m4 = await q4.next();
    c4.close();
    expect(m4["t"]).toBe("ready");
    expect(m4["id"]).toBe(id);
    expect(connect).toHaveBeenCalledTimes(1);
  });
});

describe("explicit tab close (BUGS #33)", () => {
  it('a {t:"c"} frame ENDS the SSH session and evicts the terminal — closing a tab must not leave a ghost tmux client', async () => {
    let closeCb: (() => void) | undefined;
    let closed = false;
    const session: TerminalSession = {
      write: () => {},
      onData: () => {},
      onClose: (cb) => {
        closeCb = cb;
      },
      resize: () => {},
      close: () => {
        closed = true;
        closeCb?.();
      }
    };
    const terminals = new TerminalRegistry();
    app = Fastify();
    await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals, connect: vi.fn(async () => session), log: QUIET });
    await app.ready();
    const q = frameQueue();
    const client = await app.injectWS("/terminal/mac-studio?tmux=pantheon", {}, { onInit: (ws) => ws.on("message", q.push) });
    const ready = await q.next();
    expect(terminals.get(String(ready["id"]))).toBeDefined();
    client.send(JSON.stringify({ t: "c" }));
    await waitFor(() => closed);
    expect(terminals.get(String(ready["id"]))).toBeUndefined();
    client.close();
  });

  it("a plain socket drop (no close frame) still only DETACHES — the session stays reconnectable", async () => {
    let closed = false;
    const session: TerminalSession = { write: () => {}, onData: () => {}, onClose: () => {}, resize: () => {}, close: () => (closed = true) };
    const terminals = new TerminalRegistry();
    app = Fastify();
    await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals, connect: vi.fn(async () => session), log: QUIET });
    await app.ready();
    const q = frameQueue();
    const client = await app.injectWS("/terminal/mac-studio", {}, { onInit: (ws) => ws.on("message", q.push) });
    const ready = await q.next();
    client.close();
    await new Promise((r) => setTimeout(r, 20));
    expect(closed).toBe(false);
    expect(terminals.get(String(ready["id"]))).toBeDefined();
  });
});

describe("terminal WebSocket route — machine shell (?shell=1, F2 Task 7)", () => {
  const ROOT = "/Users/karl/Documents/Claude Projects";
  const SHELL_LINE = "tmux new-session -A -s 'sh-mac-studio' -c '/Users/karl/Documents/Claude Projects'";
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const NAME_RULE = "cannot name a tmux shell session (letters, digits, '_' and '-' only, at most 61 characters)";

  function registryWith(...names: string[]): RegistryService {
    const svc = new RegistryService(new SqliteRegistry(":memory:"));
    for (const logicalName of names) {
      const m = svc.createDevMachine({ logicalName, host: "192.168.1.192", user: "karl", enabled: true });
      svc.markProvisioned(m.id, "harness");
    }
    return svc;
  }

  type ShellDeps = Pick<TerminalRouteDeps, "projectsRootFor" | "consoleStore" | "log">;

  /** Mount the route with the shell deps on a fresh app; `open` returns a socket's first proactive frame. */
  async function mount(deps: ShellDeps, registry = registryWith("mac-studio"), connect: ReturnType<typeof vi.fn> = vi.fn(async () => fakeSession())) {
    const server = Fastify();
    app = server;
    await registerTerminalRoute(server, { registry, terminals: new TerminalRegistry(), connect: connect as never, log: QUIET, ...deps });
    await server.ready();
    const open = async (url: string): Promise<Record<string, unknown>> => {
      const q = frameQueue();
      const client = await server.injectWS(url, {}, { onInit: (ws) => ws.on("message", q.push) });
      const first = await q.next();
      client.close();
      return first;
    };
    return { connect, open, server };
  }

  it("?shell=1 opens the machine shell: attach-or-create of sh-<machine> in that machine's projects root, written ahead (T11-12) — an attempted row before the dial, a result opened_shell row once the PTY is up", async () => {
    const projectsRootFor = vi.fn((name: string) => (name === "mac-studio" ? ROOT : undefined));
    const store = new SqliteConsoleStore();
    const append = vi.spyOn(store, "appendSubmitLog");
    const { connect, open } = await mount({ projectsRootFor, consoleStore: store });
    const first = await open("/terminal/mac-studio?shell=1");
    expect(first["t"]).toBe("ready");
    expect(connect).toHaveBeenCalledTimes(1);
    expect(String(connect.mock.calls[0]?.[2]).endsWith(SHELL_LINE)).toBe(true);
    expect(projectsRootFor).toHaveBeenCalledWith("mac-studio");
    expect(append.mock.calls.map((c) => c[0].rowKind)).toEqual(["attempted", "result"]);
    expect(append.mock.invocationCallOrder[0]!).toBeLessThan(connect.mock.invocationCallOrder[0]!);
    expect(append.mock.invocationCallOrder[1]!).toBeGreaterThan(connect.mock.invocationCallOrder[0]!);
    const [attempted, result] = append.mock.results.map((r) => r.value as SubmitLogRow) as [SubmitLogRow, SubmitLogRow];
    expect(attempted).toMatchObject({ rowKind: "attempted", outcome: null, machine: "mac-studio", tmuxSession: "sh-mac-studio", cardId: null, textMasked: null, reason: null });
    expect(attempted.idempotencyKey).toMatch(UUID_RE);
    expect(attempted.at).toBe(new Date(attempted.at).toISOString());
    expect(result).toMatchObject({ rowKind: "result", outcome: "opened_shell", idempotencyKey: attempted.idempotencyKey, machine: "mac-studio", tmuxSession: "sh-mac-studio", cardId: null, textMasked: null, reason: null });
    expect(store.findSubmitResult(attempted.idempotencyKey)).toEqual(result);
  });

  it("ruling T11-17: ?shell=1 fails closed on a mount without the console store — a labelled frame, no dial", async () => {
    const { connect, open } = await mount({ projectsRootFor: () => ROOT });
    expect(await open("/terminal/mac-studio?shell=1")).toEqual({ t: "e", m: "machine shell refused — this terminal mount keeps no audit log" });
    expect(connect).not.toHaveBeenCalled();
  });

  it("ruling T11-17: the machine is resolved before any row — an unknown, disabled or unprovisioned machine writes nothing and dials nothing", async () => {
    const registry = registryWith("mac-studio");
    registry.createDevMachine({ logicalName: "parked", host: "192.168.1.193", user: "karl", enabled: false });
    registry.createDevMachine({ logicalName: "fresh", host: "192.168.1.194", user: "karl", enabled: true });
    const store = new SqliteConsoleStore();
    const append = vi.spyOn(store, "appendSubmitLog");
    const { connect, open } = await mount({ projectsRootFor: () => ROOT, consoleStore: store }, registry);
    expect(await open("/terminal/ghost?shell=1")).toEqual({ t: "e", m: "no dev machine with logicalName 'ghost'" });
    expect(await open("/terminal/parked?shell=1")).toEqual({ t: "e", m: "dev machine 'parked' is disabled" });
    expect(await open("/terminal/fresh?shell=1")).toEqual({ t: "e", m: "dev machine 'fresh' is not provisioned" });
    expect(append).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it("ruling T11-12: a dial that fails after the attempted row writes a result failed row; the frame stays the generic label", async () => {
    const store = new SqliteConsoleStore();
    const append = vi.spyOn(store, "appendSubmitLog");
    const refused = vi.fn(async () => {
      throw new SshConnectionError("SSH connection to mac-studio (karl@192.168.1.192) failed");
    });
    const { open } = await mount({ projectsRootFor: () => ROOT, consoleStore: store }, registryWith("mac-studio"), refused);
    expect(await open("/terminal/mac-studio?shell=1")).toEqual({ t: "e", m: "terminal open failed" });
    expect(refused).toHaveBeenCalledTimes(1);
    const rows = append.mock.results.map((r) => r.value as SubmitLogRow);
    expect(rows.map((r) => [r.rowKind, r.outcome, r.reason])).toEqual([["attempted", null, null], ["result", "failed", "open_failed"]]);
    expect(rows[1]!.idempotencyKey).toBe(rows[0]!.idempotencyKey);
  });

  it("a tmux tab or a plain login shell never consults the projects root or the audit log", async () => {
    const projectsRootFor = vi.fn(() => ROOT);
    const store = new SqliteConsoleStore();
    const append = vi.spyOn(store, "appendSubmitLog");
    const { connect, open } = await mount({ projectsRootFor, consoleStore: store });
    expect((await open("/terminal/mac-studio?tmux=pantheon"))["t"]).toBe("ready");
    expect((await open("/terminal/mac-studio"))["t"]).toBe("ready");
    expect(connect).toHaveBeenCalledTimes(2);
    expect(projectsRootFor).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it("?shell=1 is refused with 400 alongside ?tmux= or ?create=, or with any value but 1 — before any dial", async () => {
    const { connect, server } = await mount({ projectsRootFor: () => ROOT });
    for (const url of [
      "/terminal/mac-studio?shell=1&tmux=pantheon",
      "/terminal/mac-studio?shell=1&create=1",
      "/terminal/mac-studio?shell=yes",
      "/terminal/mac-studio?shell=1&shell=1"
    ]) {
      await expect(server.injectWS(url)).rejects.toThrow(/400/);
    }
    expect(connect).not.toHaveBeenCalled();
  });

  it("a machine without a projects root → the labelled first frame and no dial (whether the lookup answers undefined or is not wired)", async () => {
    const expected = { t: "e", m: "no projects root configured for mac-studio — add machines.mac-studio.projectsRoot to the console settings file" };
    const unset = await mount({ projectsRootFor: () => undefined });
    expect(await unset.open("/terminal/mac-studio?shell=1")).toEqual(expected);
    expect(unset.connect).not.toHaveBeenCalled();
    await unset.server.close();
    const unwired = await mount({});
    expect(await unwired.open("/terminal/mac-studio?shell=1")).toEqual(expected);
    expect(unwired.connect).not.toHaveBeenCalled();
  });

  it("a logical name that cannot name a tmux session (a '.', or over 61 characters) → the labelled first frame; no dial, no audit row, never a 500", async () => {
    const long = "m".repeat(62);
    const fits = "m".repeat(61);
    const store = new SqliteConsoleStore();
    const append = vi.spyOn(store, "appendSubmitLog");
    const { connect, open } = await mount({ projectsRootFor: () => ROOT, consoleStore: store }, registryWith("mac.studio", long, fits));
    expect(await open("/terminal/mac.studio?shell=1")).toEqual({ t: "e", m: `machine name mac.studio ${NAME_RULE}` });
    expect(await open(`/terminal/${long}?shell=1`)).toEqual({ t: "e", m: `machine name ${long} ${NAME_RULE}` });
    expect(connect).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
    // The boundary: 61 characters plus the "sh-" prefix is exactly the 64-character tmux session name cap.
    expect((await open(`/terminal/${fits}?shell=1`))["t"]).toBe("ready");
    expect(String(connect.mock.calls[0]?.[2])).toContain(`-s 'sh-${fits}'`);
  });

  it("ruling T11-12: every new-dial ?shell=1 open is audited — no per-process Set: two opens are two row pairs, another machine gets its own", async () => {
    const store = new SqliteConsoleStore();
    const append = vi.spyOn(store, "appendSubmitLog");
    const { connect, open } = await mount({ projectsRootFor: () => ROOT, consoleStore: store }, registryWith("mac-studio", "linux-box"));
    expect((await open("/terminal/mac-studio?shell=1"))["t"]).toBe("ready");
    expect((await open("/terminal/mac-studio?shell=1"))["t"]).toBe("ready");
    expect(connect).toHaveBeenCalledTimes(2);
    expect(append).toHaveBeenCalledTimes(4);
    const rows = append.mock.results.map((r) => r.value as SubmitLogRow);
    expect(rows.map((r) => [r.rowKind, r.outcome, r.machine])).toEqual([
      ["attempted", null, "mac-studio"],
      ["result", "opened_shell", "mac-studio"],
      ["attempted", null, "mac-studio"],
      ["result", "opened_shell", "mac-studio"]
    ]);
    expect(rows[2]!.idempotencyKey).not.toBe(rows[0]!.idempotencyKey); // a fresh key per open
    expect((await open("/terminal/linux-box?shell=1"))["t"]).toBe("ready");
    expect(append).toHaveBeenCalledTimes(6);
    expect((append.mock.results[5]?.value as SubmitLogRow)).toMatchObject({ outcome: "opened_shell", machine: "linux-box", tmuxSession: "sh-linux-box" });
  });

  it("?session=<id>&shell=1&from=0 reattaches the shell (no dial, no row: T11-12); without from it is a reload: a fresh dial and its row pair (BUGS #100); the id without shell=1 is refused", async () => {
    const store = new SqliteConsoleStore();
    const append = vi.spyOn(store, "appendSubmitLog");
    const sessions: EndableSession[] = [];
    const dial = vi.fn(async () => {
      const s = endableSession();
      sessions.push(s);
      return s;
    });
    const { connect, open } = await mount({ projectsRootFor: () => ROOT, consoleStore: store }, registryWith("mac-studio"), dial);
    const ready = await open("/terminal/mac-studio?shell=1");
    const id = String(ready["id"]);
    expect(append).toHaveBeenCalledTimes(2);
    expect(await open(`/terminal/mac-studio?shell=1&session=${id}&from=0`)).toEqual({ t: "ready", id, pos: 0, hb: 15000 });
    expect(connect).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledTimes(2);
    const reloaded = await open(`/terminal/mac-studio?shell=1&session=${id}`);
    expect(reloaded["t"]).toBe("ready");
    expect(reloaded["id"]).not.toBe(id);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(append.mock.calls.map((c) => c[0].rowKind)).toEqual(["attempted", "result", "attempted", "result"]);
    expect(sessions.map((s) => s.closed)).toEqual([true, false]); // the first shell terminal is ended, the new one is up
    const other = await open(`/terminal/mac-studio?session=${String(reloaded["id"])}`);
    expect(other["t"]).toBe("e");
    expect(String(other["m"])).toMatch(/does not belong/i);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(append).toHaveBeenCalledTimes(4);
  });

  it("a machine-shell reload whose attempted audit row cannot be written is refused before any dial and keeps the first shell terminal (BUGS #100)", async () => {
    const store = new SqliteConsoleStore();
    const real = store.appendSubmitLog.bind(store);
    let rows = 0;
    vi.spyOn(store, "appendSubmitLog").mockImplementation((row: SubmitLogInsert) => {
      rows++;
      if (rows === 3) throw new Error("disk full");
      return real(row);
    });
    const sessions: EndableSession[] = [];
    const dial = vi.fn(async () => {
      const s = endableSession();
      sessions.push(s);
      return s;
    });
    const { connect, open } = await mount({ projectsRootFor: () => ROOT, consoleStore: store }, registryWith("mac-studio"), dial);
    const id = String((await open("/terminal/mac-studio?shell=1"))["id"]);
    const refused = await open(`/terminal/mac-studio?shell=1&session=${id}`);
    expect(refused["t"]).toBe("e");
    expect(String(refused["m"])).toMatch(/audit row could not be written/);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(sessions.map((s) => s.closed)).toEqual([false]); // the first shell terminal is kept
    expect(await open(`/terminal/mac-studio?shell=1&session=${id}&from=0`)).toEqual({ t: "ready", id, pos: 0, hb: 15000 });
  });

  it("ruling T11-12: an attempted row that cannot be written refuses the shell before any dial — one error line (T7-2), a labelled frame without raw error text, and the next open retries", async () => {
    const real = new SqliteConsoleStore();
    let fail = true;
    const consoleStore = {
      appendSubmitLog: vi.fn((row: SubmitLogInsert) => {
        if (fail) throw new Error("SQLITE_BUSY: database is locked (RAW-ERROR-TEXT)");
        return real.appendSubmitLog(row);
      })
    };
    // A root the logged line must never carry.
    const root = "/srv/projects-root-canary";
    const error = vi.fn();
    const log: PollerLogger = { info: vi.fn(), warn: vi.fn(), error };
    const { connect, open } = await mount({ projectsRootFor: () => root, consoleStore, log });
    const refused = await open("/terminal/mac-studio?shell=1");
    expect(refused).toEqual({ t: "e", m: "machine shell refused — its audit row could not be written" });
    expect(connect).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
    const [fields, msg] = error.mock.calls[0] as [Record<string, unknown>, string];
    expect(msg).toBe("console shell: audit row not written; nothing dialled");
    expect(fields).toMatchObject({ event: "console.shell_audit_failed", machine: "mac-studio", row: "attempted" });
    expect(typeof fields["correlationId"]).toBe("string");
    expect(String((fields["err"] as { message?: string })?.message)).toContain("SQLITE_BUSY");
    expect(JSON.stringify(error.mock.calls)).not.toContain(root);
    expect(log.info).not.toHaveBeenCalled();
    fail = false;
    expect((await open("/terminal/mac-studio?shell=1"))["t"]).toBe("ready");
    expect(connect).toHaveBeenCalledTimes(1);
    expect(consoleStore.appendSubmitLog).toHaveBeenCalledTimes(3);
  });

  it("ruling T11-17 + triage 61: a result row that cannot be written once the PTY is up — the error line BEFORE the PTY closes, the PTY closed, a labelled frame; the attempted row records the open", async () => {
    const order: string[] = [];
    const session: TerminalSession = { write: () => {}, onData: () => {}, onClose: () => {}, resize: () => {}, close: () => void order.push("close") };
    const real = new SqliteConsoleStore();
    const consoleStore = {
      appendSubmitLog: vi.fn((row: SubmitLogInsert) => {
        if (row.rowKind === "result") throw new Error("SQLITE_FULL: database or disk is full");
        return real.appendSubmitLog(row);
      })
    };
    const log: PollerLogger = { info: vi.fn(), warn: vi.fn((): void => void order.push("warn")), error: vi.fn((): void => void order.push("error")) };
    const { connect, open } = await mount({ projectsRootFor: () => ROOT, consoleStore, log }, registryWith("mac-studio"), vi.fn(async () => session));
    expect(await open("/terminal/mac-studio?shell=1")).toEqual({ t: "e", m: "machine shell closed — its audit row could not be written" });
    expect(connect).toHaveBeenCalledTimes(1);
    expect(order.slice(0, 2)).toEqual(["error", "close"]);
    const [fields, msg] = (log.error as ReturnType<typeof vi.fn>).mock.calls[0] as [Record<string, unknown>, string];
    expect(msg).toBe("console shell: audit row not written; session closed");
    expect(fields).toMatchObject({ event: "console.shell_audit_failed", machine: "mac-studio", row: "result" });
    // The attempted row stands alone: it records that a shell was opened.
    const attempted = consoleStore.appendSubmitLog.mock.results[0]?.value as SubmitLogRow;
    expect(attempted).toMatchObject({ rowKind: "attempted", tmuxSession: "sh-mac-studio" });
    expect(real.findSubmitResult(attempted.idempotencyKey)).toBeUndefined();
  });

  it("a throwing logger never breaks the answer: the refusal still reaches the socket and the line falls back to stderr with loggerFailed (the poller's rule)", async () => {
    const consoleStore = {
      appendSubmitLog: vi.fn(() => {
        throw new Error("SQLITE_BUSY: database is locked");
      })
    };
    const log: PollerLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(() => {
        throw new Error("logger down");
      })
    };
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const { open } = await mount({ projectsRootFor: () => ROOT, consoleStore, log });
      const refused = await open("/terminal/mac-studio?shell=1");
      expect(String(refused["m"])).toMatch(/audit row could not be written/);
      const line = stderr.mock.calls.map((c) => String(c[0])).find((l) => l.includes("console.shell_audit_failed"));
      expect(line).toBeDefined();
      expect(JSON.parse(String(line)) as Record<string, unknown>).toMatchObject({
        level: "error",
        event: "console.shell_audit_failed",
        machine: "mac-studio",
        loggerFailed: true,
        msg: "console shell: audit row not written; nothing dialled"
      });
    } finally {
      stderr.mockRestore();
    }
  });

  it("ruling T11-17: ?tmux=sh-<…>&create=1 is refused with a labelled frame — a machine shell is created only through ?shell=1; a plain ?tmux=sh-<…> attach stays (recorded D18 residual)", async () => {
    const store = new SqliteConsoleStore();
    const append = vi.spyOn(store, "appendSubmitLog");
    const { connect, open } = await mount({ projectsRootFor: () => ROOT, consoleStore: store });
    expect(await open("/terminal/mac-studio?tmux=sh-mac-studio&create=1")).toEqual({ t: "e", m: "a machine shell (sh-…) is opened only through ?shell=1" });
    expect(await open("/terminal/mac-studio?tmux=sh-other&create=1")).toEqual({ t: "e", m: "a machine shell (sh-…) is opened only through ?shell=1" });
    expect(connect).not.toHaveBeenCalled();
    expect((await open("/terminal/mac-studio?tmux=sh-mac-studio"))["t"]).toBe("ready");
    expect(String(connect.mock.calls[0]?.[2])).toMatch(/tmux attach-session -t '=sh-mac-studio'$/);
    // A project session named like the shells' neighbours is not in the namespace.
    expect((await open("/terminal/mac-studio?tmux=shell-x&create=1"))["t"]).toBe("ready");
    expect(append).not.toHaveBeenCalled();
  });
});

describe("terminal WebSocket route — a failed open is logged (triage 14, L12)", () => {
  it("one warn line per failed terminal or shell open: machine, correlation id, a fixed reason and the error's class — never its message, a path or user@host", async () => {
    const warn = vi.fn();
    const log: PollerLogger = { info: vi.fn(), warn, error: vi.fn() };
    const refusedDial = vi.fn(async () => {
      throw new SshConnectionError("SSH connection to mac-studio (karl@192.168.1.192) failed");
    });
    app = Fastify();
    const store = new SqliteConsoleStore();
    await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals: new TerminalRegistry(), connect: refusedDial, projectsRootFor: () => "/srv/secret-root", consoleStore: store, log });
    await app.ready();
    const open = async (url: string): Promise<Record<string, unknown>> => {
      const q = frameQueue();
      const client = await app!.injectWS(url, {}, { onInit: (ws) => ws.on("message", q.push) });
      const first = await q.next();
      client.close();
      return first;
    };
    expect(await open("/terminal/mac-studio")).toEqual({ t: "e", m: "terminal open failed" });
    expect(await open("/terminal/mac-studio?shell=1")).toEqual({ t: "e", m: "terminal open failed" });
    expect(await open("/terminal/mac-studio?tmux=" + encodeURIComponent("x;id"))).toMatchObject({ t: "e" });
    expect(await open("/terminal/ghost")).toMatchObject({ t: "e" });
    expect(warn).toHaveBeenCalledTimes(4);
    const lines = warn.mock.calls.map((c) => c[0] as Record<string, unknown>);
    expect(lines[0]).toEqual({ event: "terminal.open_failed", machine: "mac-studio", shell: false, reason: "connect_failed", errName: "SshConnectionError", correlationId: expect.any(String) as string });
    expect(lines[1]).toMatchObject({ event: "terminal.open_failed", machine: "mac-studio", shell: true, reason: "connect_failed" });
    expect(lines[2]).toMatchObject({ event: "terminal.open_failed", machine: "mac-studio", shell: false, reason: "refused", errName: "TmuxError" });
    expect(lines[3]).toMatchObject({ event: "terminal.open_failed", machine: "ghost", reason: "refused", errName: "TerminalError" });
    expect(warn.mock.calls.every((c) => c[1] === "terminal open failed")).toBe(true);
    const logged = JSON.stringify(warn.mock.calls);
    for (const leak of ["@", "192.168", "secret-root", "x;id", "no dev machine"]) expect(logged).not.toContain(leak);
  });
});

// Final review (BUGS #72): a failed open that is an SshConnectionError with an ssh2 cause adds its level and code to
// `terminal.open_failed` — never the ssh2 error's text (D13 L6, triage 14 L12).
describe("terminal WebSocket route — terminal.open_failed carries the ssh2 level and code (BUGS #72)", () => {
  it("through the real connectTerminal, the line has sshLevel and sshCode and none of the ssh2 text (a fake secret, an IP)", async () => {
    const CARD = `pk1_${"9a".repeat(32)}`;
    const keyDir = mkdtempSync(join(tmpdir(), "pantheon-term72-"));
    try {
      const custody = new FileKeyCustody(keyDir);
      await custody.storeKeyPair("harness", "-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET-DO-NOT-LEAK\n-----END OPENSSH PRIVATE KEY-----\n", "ssh-ed25519 AAAA test\n");
      const failing = {
        on(ev: string, cb: (...a: unknown[]) => void) {
          if (ev === "error") queueMicrotask(() => cb(Object.assign(new Error(`connect ECONNREFUSED 10.9.8.7:22 replayed ${CARD}`), { level: "client-socket", code: "ECONNREFUSED" })));
          return failing;
        },
        connect: () => undefined,
        shell: () => undefined,
        exec: () => undefined,
        end: () => undefined
      };
      const connect: TerminalRouteDeps["connect"] = (target, handle, command) =>
        connectTerminal(target, handle, { custody, clientFactory: () => failing as never }, command === undefined ? {} : { command });
      const warn = vi.fn();
      app = Fastify();
      await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals: new TerminalRegistry(), connect, log: { info: vi.fn(), warn, error: vi.fn() } });
      await app.ready();
      const q = frameQueue();
      const client = await app.injectWS("/terminal/mac-studio", {}, { onInit: (ws) => ws.on("message", q.push) });
      expect(await q.next()).toEqual({ t: "e", m: "terminal open failed" });
      client.close();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toEqual({
        event: "terminal.open_failed",
        machine: "mac-studio",
        shell: false,
        reason: "connect_failed",
        errName: "SshConnectionError",
        sshLevel: "client-socket",
        sshCode: "ECONNREFUSED",
        correlationId: expect.any(String) as string
      });
      const logged = JSON.stringify(warn.mock.calls);
      for (const leak of [CARD, "10.9.8.7", "replayed", "karl@", "192.168", "SECRET-DO-NOT-LEAK"]) expect(logged).not.toContain(leak);
    } finally {
      rmSync(keyDir, { recursive: true, force: true });
    }
  });
});

// BUGS #99: "I keep getting a disconnected on the webpage" could not be explained, because the service logged
// nothing for a terminal that was attached, detached or ended.
describe("terminal WebSocket route — a terminal's life is logged (BUGS #99)", () => {
  /** A session whose close() is observed, as a real SSH stream's is. */
  function closingSession(): TerminalSession {
    const closeCbs: Array<() => void> = [];
    return { write: () => {}, onData: () => {}, onClose: (cb) => void closeCbs.push(cb), resize: () => {}, close: () => closeCbs.forEach((cb) => cb()) };
  }
  async function mount(): Promise<{ infos: Array<Record<string, unknown>>; of: (event: string) => Array<Record<string, unknown>> }> {
    const infos: Array<Record<string, unknown>> = [];
    const log: PollerLogger = { info: (obj: unknown) => void infos.push(obj as Record<string, unknown>), warn: () => {}, error: () => {} };
    app = Fastify();
    await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals: new TerminalRegistry(), connect: vi.fn(async () => closingSession()), log });
    await app.ready();
    return { infos, of: (event) => infos.filter((i) => i["event"] === event) };
  }
  async function open(url: string): Promise<{ client: Awaited<ReturnType<FastifyInstance["injectWS"]>>; id: string }> {
    const q = frameQueue();
    const client = await app!.injectWS(url, {}, { onInit: (ws) => ws.on("message", q.push) });
    const ready = await q.next();
    return { client, id: String(ready["id"]) };
  }

  it("logs an attach with the machine and a short terminal tag, never the whole reconnect id", async () => {
    const { infos, of } = await mount();
    const { client, id } = await open("/terminal/mac-studio");
    expect(of("terminal.attached")).toEqual([
      expect.objectContaining({ event: "terminal.attached", machine: "mac-studio", shell: false, terminal: id.slice(0, 8), resume: "none" })
    ]);
    expect(typeof of("terminal.attached")[0]!["correlationId"]).toBe("string");
    expect(JSON.stringify(infos)).not.toContain(id);
    client.close();
  });

  it("logs the WebSocket close code when the browser side goes away", async () => {
    const { of } = await mount();
    const { client, id } = await open("/terminal/mac-studio");
    client.terminate(); // the connection drops with no closing handshake: what a network break looks like
    await waitFor(() => of("terminal.detached").length === 1);
    expect(of("terminal.detached")[0]).toEqual(expect.objectContaining({ machine: "mac-studio", terminal: id.slice(0, 8), closeCode: 1006 }));
  });

  it("says whether a session id was reattached or had expired", async () => {
    const { of } = await mount();
    const first = await open("/terminal/mac-studio");
    first.client.terminate();
    await waitFor(() => of("terminal.detached").length === 1);
    const again = await open(`/terminal/mac-studio?session=${first.id}`);
    const fresh = await open("/terminal/mac-studio?session=00000000-0000-4000-8000-000000000000");
    expect(of("terminal.attached").map((i) => i["resume"])).toEqual(["none", "reattached", "expired"]);
    expect(again.id).toBe(first.id);
    again.client.close();
    fresh.client.close();
  });

  it("logs a terminal's end once, however often a browser reattached to it", async () => {
    const { of } = await mount();
    const first = await open("/terminal/mac-studio");
    first.client.terminate();
    await waitFor(() => of("terminal.detached").length === 1);
    const again = await open(`/terminal/mac-studio?session=${first.id}`);
    again.client.send(JSON.stringify({ t: "c" }));
    await waitFor(() => of("terminal.ended").length >= 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(of("terminal.ended")).toHaveLength(1);
    again.client.close();
  });

  it("logs why a terminal ended", async () => {
    const { of } = await mount();
    const { client, id } = await open("/terminal/mac-studio");
    client.send(JSON.stringify({ t: "c" }));
    await waitFor(() => of("terminal.ended").length === 1);
    expect(of("terminal.ended")[0]).toEqual(expect.objectContaining({ machine: "mac-studio", shell: false, terminal: id.slice(0, 8), cause: "client_closed" }));
    client.close();
  });
});

describe("terminal WebSocket route — a reconnecting browser resumes where it was (BUGS #99)", () => {
  async function mount(): Promise<{ session: () => ReturnType<typeof fakeSession>; connect: ReturnType<typeof vi.fn> }> {
    let session: ReturnType<typeof fakeSession> | undefined;
    const connect = vi.fn(async () => (session = fakeSession()));
    app = Fastify();
    await registerTerminalRoute(app, { registry: provisionedRegistry(true), terminals: new TerminalRegistry(), connect, log: QUIET });
    await app.ready();
    return { session: () => session!, connect };
  }
  /** A first client that received "abc" and then dropped; "def" was produced while nobody was attached. */
  async function droppedAfterAbc(session: () => ReturnType<typeof fakeSession>): Promise<string> {
    const q = frameQueue();
    const client = await app!.injectWS("/terminal/mac-studio", {}, { onInit: (ws) => ws.on("message", q.push) });
    const ready = await q.next();
    expect(ready).toEqual({ t: "ready", id: ready["id"], pos: 0, hb: 15000 });
    session().emitData("abc");
    expect(await q.next()).toEqual({ t: "o", d: "abc" });
    client.terminate();
    await new Promise((r) => setTimeout(r, 50)); // the service sees the drop and detaches
    session().emitData("def");
    return String(ready["id"]);
  }

  it("answers ?session=<id>&from=<n> with the position and exactly the missed output", async () => {
    const { session } = await mount();
    const id = await droppedAfterAbc(session);
    const q = frameQueue();
    const client = await app!.injectWS(`/terminal/mac-studio?session=${id}&from=3`, {}, { onInit: (ws) => ws.on("message", q.push) });
    expect(await q.next()).toEqual({ t: "ready", id, pos: 3, hb: 15000 });
    expect(await q.next()).toEqual({ t: "o", d: "def", missed: true });
    client.close();
  });

  it.each(["x", "-1", "1e3", "3.0", "99999999999999999999"])("treats from=%s as no position: the scrollback is replayed", async (from) => {
    const { session } = await mount();
    const id = await droppedAfterAbc(session);
    const q = frameQueue();
    const client = await app!.injectWS(`/terminal/mac-studio?session=${id}&from=${from}`, {}, { onInit: (ws) => ws.on("message", q.push) });
    expect(await q.next()).toEqual({ t: "ready", id, pos: 0, hb: 15000 });
    expect(await q.next()).toEqual({ t: "o", d: "abcdef", replay: true });
    client.close();
  });

  it("a plain GET of the terminal address dials nothing and is no 401 or 403 (the browser's signed-out probe)", async () => {
    const { connect } = await mount();
    const res = await app!.inject({ method: "GET", url: "/terminal/mac-studio", headers: { accept: "application/json" } });
    expect(res.statusCode).toBe(404);
    expect(connect).not.toHaveBeenCalled();
  });
});

describe("terminal WebSocket route — a reloaded page gets a fresh tmux attach (BUGS #100)", () => {
  /** `beforeDial(n)` runs inside the n-th dial (1-based) before its session exists: delay it, or throw to fail it. */
  async function mount(opts: { beforeDial?: (n: number) => Promise<void>; registry?: RegistryService } = {}) {
    const sessions: EndableSession[] = [];
    const connect = vi.fn(async (..._args: unknown[]) => {
      await opts.beforeDial?.(connect.mock.calls.length);
      const s = endableSession();
      sessions.push(s);
      return s;
    });
    const infos: Array<Record<string, unknown>> = [];
    const log: PollerLogger = { info: (obj: unknown) => void infos.push(obj as Record<string, unknown>), warn: () => {}, error: () => {} };
    const terminals = new TerminalRegistry();
    app = Fastify();
    await registerTerminalRoute(app, { registry: opts.registry ?? provisionedRegistry(true), terminals, connect, log });
    await app.ready();
    const open = async (url: string) => {
      const q = frameQueue();
      const client = await app!.injectWS(url, {}, { onInit: (ws) => ws.on("message", q.push) });
      return { client, q, first: await q.next() };
    };
    const of = (event: string) => infos.filter((i) => i["event"] === event);
    return { sessions, connect, terminals, open, of };
  }

  /** A first page on ?tmux=pantheon whose connection then drops, as a reload drops it; returns its terminal id. */
  async function openedThenDropped(env: Awaited<ReturnType<typeof mount>>): Promise<string> {
    const { client, first } = await env.open("/terminal/mac-studio?tmux=pantheon");
    client.terminate();
    await waitFor(() => env.of("terminal.detached").length === 1);
    return String(first["id"]);
  }

  it("a reload (?session=<id>, no from) onto a live tmux terminal dials afresh with the same command, answers with a new id and ends the old terminal", async () => {
    const env = await mount();
    const id1 = await openedThenDropped(env);
    const { client, first } = await env.open(`/terminal/mac-studio?tmux=pantheon&session=${id1}`);
    expect(first["t"]).toBe("ready");
    expect(first["id"]).not.toBe(id1);
    expect(env.connect).toHaveBeenCalledTimes(2);
    expect(env.connect.mock.calls[1]![2]).toBe(env.connect.mock.calls[0]![2]);
    expect(env.sessions[0]!.closed).toBe(true);
    expect(env.sessions[1]!.closed).toBe(false);
    expect(env.terminals.get(id1)).toBeUndefined();
    expect(env.of("terminal.attached").map((i) => i["resume"])).toEqual(["none", "refreshed"]);
    expect(env.of("terminal.ended")).toEqual([expect.objectContaining({ terminal: id1.slice(0, 8), cause: "replaced" })]);
    client.close();
  });

  it("a reconnect with from onto a tmux terminal still reattaches: same id, no dial, the missed output", async () => {
    const env = await mount();
    const { client, q, first } = await env.open("/terminal/mac-studio?tmux=pantheon");
    const id = String(first["id"]);
    env.sessions[0]!.emitData("abc");
    expect(await q.next()).toEqual({ t: "o", d: "abc" });
    client.terminate();
    await waitFor(() => env.of("terminal.detached").length === 1);
    env.sessions[0]!.emitData("def");
    const again = await env.open(`/terminal/mac-studio?tmux=pantheon&session=${id}&from=3`);
    expect(again.first).toEqual({ t: "ready", id, pos: 3, hb: 15000 });
    expect(await again.q.next()).toEqual({ t: "o", d: "def", missed: true });
    expect(env.connect).toHaveBeenCalledTimes(1);
    again.client.close();
  });

  it("a reload whose dial fails sends the error frame and leaves the old terminal live", async () => {
    const env = await mount({
      beforeDial: async (n) => {
        if (n === 2) throw new SshConnectionError("unreachable");
      }
    });
    const id1 = await openedThenDropped(env);
    const { first } = await env.open(`/terminal/mac-studio?tmux=pantheon&session=${id1}`);
    expect(first["t"]).toBe("e");
    expect(env.terminals.get(id1)?.isClosed).toBe(false);
    expect(env.sessions[0]!.closed).toBe(false);
  });

  it("a reload with an id from another tmux target is refused before any dial", async () => {
    const env = await mount();
    const id1 = await openedThenDropped(env);
    const { first } = await env.open(`/terminal/mac-studio?tmux=other&session=${id1}`);
    expect(first["t"]).toBe("e");
    expect(String(first["m"])).toMatch(/does not belong/i);
    expect(env.connect).toHaveBeenCalledTimes(1);
    expect(env.terminals.get(id1)?.isClosed).toBe(false);
  });

  it("two reloads with one id (a duplicated browser tab) each get their own new terminal; the old one ends once", async () => {
    const env = await mount();
    const id1 = await openedThenDropped(env);
    const url = `/terminal/mac-studio?tmux=pantheon&session=${id1}`;
    const [a, b] = await Promise.all([env.open(url), env.open(url)]);
    expect([a.first["t"], b.first["t"]]).toEqual(["ready", "ready"]);
    const ids = [a.first["id"], b.first["id"]];
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain(id1);
    expect(env.connect).toHaveBeenCalledTimes(3);
    expect(env.of("terminal.attached").map((i) => i["resume"])).toEqual(["none", "refreshed", "refreshed"]); // both raced the refresh
    expect(env.of("terminal.ended").filter((e) => e["cause"] === "replaced")).toHaveLength(1);
    a.client.close();
    b.client.close();
  });

  it("a reload while the original tab is still attached (a duplicated browser tab) tells the original its terminal ended", async () => {
    const env = await mount();
    const orig = await env.open("/terminal/mac-studio?tmux=pantheon");
    const id1 = String(orig.first["id"]);
    const dup = await env.open(`/terminal/mac-studio?tmux=pantheon&session=${id1}`);
    expect(dup.first["t"]).toBe("ready");
    expect(dup.first["id"]).not.toBe(id1);
    const told = await Promise.race([orig.q.next(), new Promise<null>((r) => setTimeout(() => r(null), 300))]);
    expect(told).toEqual({ t: "x" });
    expect(env.of("terminal.ended")).toEqual([expect.objectContaining({ terminal: id1.slice(0, 8), cause: "replaced" })]);
    orig.client.close();
    dup.client.close();
  });

  it("a reload whose browser leaves during the dial ends the new terminal and keeps the old one in its grace", async () => {
    const env = await mount({ beforeDial: (n) => (n === 2 ? new Promise((r) => setTimeout(r, 150)) : Promise.resolve()) });
    const id1 = await openedThenDropped(env);
    const client = await app!.injectWS(`/terminal/mac-studio?tmux=pantheon&session=${id1}`);
    await waitFor(() => env.connect.mock.calls.length === 2);
    client.terminate();
    await waitFor(() => env.sessions.length === 2);
    await waitFor(() => env.sessions[1]!.closed, 500);
    expect(env.terminals.get(id1)?.isClosed).toBe(false);
    expect(env.sessions[0]!.closed).toBe(false);
  });

  it("a reload onto a machine disabled since the first open is refused with a labelled frame, and nothing is dialled", async () => {
    const registry = provisionedRegistry(true);
    const env = await mount({ registry });
    const id1 = await openedThenDropped(env);
    registry.updateDevMachine(registry.getDevMachineByLogicalName("mac-studio")!.id, { enabled: false });
    const { first } = await env.open(`/terminal/mac-studio?tmux=pantheon&session=${id1}`);
    expect(first["t"]).toBe("e");
    expect(String(first["m"])).toMatch(/disabled/);
    expect(env.connect).toHaveBeenCalledTimes(1);
  });

  it("a malformed from on a tmux terminal is a reload, not a reconnect", async () => {
    const env = await mount();
    const id1 = await openedThenDropped(env);
    const { client, first } = await env.open(`/terminal/mac-studio?tmux=pantheon&session=${id1}&from=x`);
    expect(first["t"]).toBe("ready");
    expect(first["id"]).not.toBe(id1);
    expect(env.connect).toHaveBeenCalledTimes(2);
    client.close();
  });
});
