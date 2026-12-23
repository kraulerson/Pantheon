import { describe, it, expect, beforeEach, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp, bearerGuard, verifyStepUp } from "../src/http/app.js";
import { SqliteRegistry, seedDefaults } from "../src/registry/sqlite-repository.js";
import { RegistryService } from "../src/registry/service.js";
import { McpRegistrationService } from "../src/registry/mcp-registration.js";
import { createConsolePoller, type PollerLogger } from "../src/console/poller.js";
import type { DirectoryRefresher } from "../src/console/project-directory.js";
import { DEFAULT_CONSOLE_SETTINGS } from "../src/console/settings.js";
import { SqliteConsoleStore } from "../src/console/store.js";
import { SessionStore } from "../src/http/auth/session.js";
import { StepUpWindow } from "../src/http/auth/step-up.js";

const TOKEN = "super-strong-admin-token-0123456789abcdef";

function makeApp(): { app: FastifyInstance; mcpClient: { createServer: ReturnType<typeof vi.fn>; getServers: ReturnType<typeof vi.fn> } } {
  const repo = new SqliteRegistry(":memory:");
  seedDefaults(repo);
  const registry = new RegistryService(repo);
  const mcpClient = {
    createServer: vi.fn(async () => ({ success: true })),
    getServers: vi.fn(async () => ({ success: true, servers: [{ serverId: "obsidian" }] }))
  };
  const mcp = new McpRegistrationService(mcpClient as never);
  const app = buildApp({ adminToken: TOKEN, registry, mcp });
  return { app, mcpClient };
}

const auth = { authorization: `Bearer ${TOKEN}` };

describe("HTTP admin guard (fail-closed)", () => {
  let app: FastifyInstance;
  beforeEach(() => {
    ({ app } = makeApp());
  });

  it("denies a protected route with no Authorization header (401)", async () => {
    const res = await app.inject({ method: "GET", url: "/api/backends" });
    expect(res.statusCode).toBe(401);
  });

  it("denies with a wrong bearer token (403)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/backends",
      headers: { authorization: "Bearer wrong" }
    });
    expect(res.statusCode).toBe(403);
  });

  it("denies a malformed Authorization header (401)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/backends",
      headers: { authorization: TOKEN } // missing "Bearer "
    });
    expect(res.statusCode).toBe(401);
  });

  it("allows with the correct bearer token (200)", async () => {
    const res = await app.inject({ method: "GET", url: "/api/backends", headers: auth });
    expect(res.statusCode).toBe(200);
  });

  it("guards the config page too", async () => {
    expect((await app.inject({ method: "GET", url: "/admin/config" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/admin/config", headers: auth })).statusCode).toBe(200);
  });

  it("never echoes the admin token in an error body", async () => {
    const res = await app.inject({ method: "GET", url: "/api/backends", headers: { authorization: "Bearer wrong" } });
    expect(res.body).not.toContain(TOKEN);
  });
});

describe("Pluggable guard + step-up seam (D6)", () => {
  it("verifyStepUp fails closed until configured (403)", () => {
    const r = verifyStepUp({} as never);
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ status: 403, reason: "step_up_not_configured" });
  });

  it("bearerGuard accepts the exact token and rejects others", () => {
    const g = bearerGuard(TOKEN);
    expect(g({ headers: { authorization: `Bearer ${TOKEN}` } } as never)).toEqual({ ok: true });
    expect(g({ headers: {} } as never)).toMatchObject({ ok: false, status: 401 });
    expect(g({ headers: { authorization: "Bearer x" } } as never)).toMatchObject({ ok: false, status: 403 });
  });

  it("a custom guard can be plugged in (e.g. the future step-up)", async () => {
    const repo = new SqliteRegistry(":memory:");
    const registry = new RegistryService(repo);
    const mcp = new McpRegistrationService({ createServer: vi.fn(), getServers: vi.fn(async () => ({ success: true, servers: [] })) } as never);
    const app = buildApp({ adminToken: TOKEN, registry, mcp, guard: () => ({ ok: false, status: 403, reason: "step_up_required" }) });
    const res = await app.inject({ method: "GET", url: "/api/backends", headers: auth });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("step_up_required");
  });
});

describe("Internal error handling (sanitized, no leak)", () => {
  it("maps an unexpected handler throw to 500 with no raw text", async () => {
    const repo = new SqliteRegistry(":memory:");
    const registry = new RegistryService(repo);
    // mcp.list throws -> 500 sanitized on the API route (config page swallows separately)
    const mcp = new McpRegistrationService({
      createServer: vi.fn(),
      getServers: vi.fn(async () => {
        throw new Error("secret-bearing internal failure");
      })
    } as never);
    const app = buildApp({ adminToken: TOKEN, registry, mcp });
    const res = await app.inject({ method: "GET", url: "/api/mcp-servers", headers: auth });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("secret-bearing");
    expect(res.json().error).toBe("internal_error");
  });

  it("ruling T11-15 (IV-2, L9): a JSON body that is not UTF-8 is 400 invalid_utf8 — decoded by a fatal decoder BEFORE parsing, never replaced with U+FFFD", async () => {
    const { app } = makeApp();
    const json = { ...auth, "content-type": "application/json" };
    const bad: ReadonlyArray<readonly [label: string, bytes: number[]]> = [
      ["a stray 0xFF", [0xff]],
      ["CESU-8 (an encoded surrogate)", [0xed, 0xa0, 0x80]],
      ["an overlong '/'", [0xc0, 0xaf]],
      ["a truncated sequence", [0xe2, 0x82]]
    ];
    const before = (await app.inject({ method: "GET", url: "/api/backends", headers: auth })).json() as unknown[];
    for (const [label, bytes] of bad) {
      const payload = Buffer.concat([Buffer.from('{"displayName":"A'), Buffer.from(bytes), Buffer.from('B","kind":"local_alden1","endpoint":"10.0.0.9:8080","enabled":true}')]);
      const res = await app.inject({ method: "POST", url: "/api/backends", headers: json, payload });
      expect(res.statusCode, label).toBe(400);
      expect(res.json(), label).toEqual({ error: "invalid_utf8" });
    }
    expect((await app.inject({ method: "GET", url: "/api/backends", headers: auth })).json()).toEqual(before);
    // Well-formed multi-byte UTF-8 still parses.
    const ok = await app.inject({ method: "POST", url: "/api/backends", headers: json, payload: Buffer.from(JSON.stringify({ displayName: "Café ☕", kind: "local_alden1", endpoint: "10.0.0.9:8080", enabled: true }), "utf8") });
    expect(ok.statusCode).toBe(201);
    expect((ok.json() as { displayName: string }).displayName).toBe("Café ☕");
  });

  it("ruling T11-15 (L9): Fastify's own client errors keep their 4xx with a fixed body — empty, malformed and prototype-poisoned JSON 400, an oversized body 413, an unknown media type 415 — never the error's message; 5xx stays internal_error", async () => {
    const { app } = makeApp();
    const json = { ...auth, "content-type": "application/json" };
    const cases: ReadonlyArray<readonly [label: string, headers: Record<string, string>, payload: string | Buffer, status: number, error: string]> = [
      ["empty JSON body", json, "", 400, "bad_request"],
      ["malformed JSON", json, "{not json", 400, "bad_request"],
      ["__proto__ (secure-json-parse kept)", json, '{"__proto__":{"admin":true}}', 400, "bad_request"],
      ["constructor.prototype", json, '{"constructor":{"prototype":{"admin":true}}}', 400, "bad_request"],
      ["over the 1 MiB body limit", json, Buffer.alloc(1024 * 1024 + 16, 0x20), 413, "payload_too_large"],
      ["an unknown media type", { ...auth, "content-type": "application/xml" }, "<x/>", 415, "unsupported_media_type"]
    ];
    for (const [label, headers, payload, status, error] of cases) {
      const res = await app.inject({ method: "POST", url: "/api/backends", headers, payload });
      expect(res.statusCode, label).toBe(status);
      expect(res.json(), label).toEqual({ error });
      expect(res.body, label).not.toMatch(/Body|JSON|content-type|Media Type|too large/i);
    }
  });

  it("config page renders an error banner when the MCP list is unavailable", async () => {
    const repo = new SqliteRegistry(":memory:");
    seedDefaults(repo);
    const registry = new RegistryService(repo);
    const mcp = new McpRegistrationService({
      createServer: vi.fn(),
      getServers: vi.fn(async () => {
        throw new Error("peta down");
      })
    } as never);
    const app = buildApp({ adminToken: TOKEN, registry, mcp });
    const res = await app.inject({ method: "GET", url: "/admin/config", headers: auth });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatch(/role="alert"/);
    expect(res.body).toMatch(/unavailable/i);
  });
});

describe("Backends API (via inject)", () => {
  let app: FastifyInstance;
  beforeEach(() => {
    ({ app } = makeApp());
  });

  it("POST creates, GET lists, PUT updates, DELETE removes", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/backends",
      headers: auth,
      payload: { kind: "claude_cli", endpoint: "10.0.0.9:443", displayName: "Claude", enabled: true }
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;

    const list = await app.inject({ method: "GET", url: "/api/backends", headers: auth });
    expect(list.json().some((b: { id: string }) => b.id === id)).toBe(true);

    const upd = await app.inject({
      method: "PUT",
      url: `/api/backends/${id}`,
      headers: auth,
      payload: { endpoint: "10.0.0.10:443" }
    });
    expect(upd.statusCode).toBe(200);
    expect(upd.json().endpoint).toBe("10.0.0.10:443");

    const del = await app.inject({ method: "DELETE", url: `/api/backends/${id}`, headers: auth });
    expect(del.statusCode).toBe(204);
  });

  it("POST with a malformed endpoint returns 400 and persists nothing", async () => {
    const before = (await app.inject({ method: "GET", url: "/api/backends", headers: auth })).json().length;
    const res = await app.inject({
      method: "POST",
      url: "/api/backends",
      headers: auth,
      payload: { kind: "claude_cli", endpoint: "garbage", displayName: "X", enabled: true }
    });
    expect(res.statusCode).toBe(400);
    const after = (await app.inject({ method: "GET", url: "/api/backends", headers: auth })).json().length;
    expect(after).toBe(before);
  });

  it("POST with an empty displayName returns 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/backends",
      headers: auth,
      payload: { kind: "claude_cli", endpoint: "1.2.3.4:80", displayName: "", enabled: true }
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("Service-endpoints API (via inject)", () => {
  let app: FastifyInstance;
  beforeEach(() => {
    ({ app } = makeApp());
  });

  it("CRUD happy path", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/service-endpoints",
      headers: auth,
      payload: { key: "obsidian", endpoint: "10.100.23.90:9000", displayName: "Obsidian", enabled: true }
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    const upd = await app.inject({
      method: "PUT",
      url: `/api/service-endpoints/${id}`,
      headers: auth,
      payload: { enabled: false }
    });
    expect(upd.json().enabled).toBe(false);
    expect((await app.inject({ method: "DELETE", url: `/api/service-endpoints/${id}`, headers: auth })).statusCode).toBe(204);
  });

  it("rejects an unknown key with 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/service-endpoints",
      headers: auth,
      payload: { key: "bogus", endpoint: "1.2.3.4:80", displayName: "X", enabled: true }
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("Harness UI routes (frame + terminal tab + public assets)", () => {
  it("serves the harness frame (guarded) with the New Session popup", async () => {
    const { app } = makeApp();
    expect((await app.inject({ method: "GET", url: "/harness" })).statusCode).toBe(401); // guarded
    const res = await app.inject({ method: "GET", url: "/harness", headers: auth });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatch(/New Session/i);
  });

  it("serves a terminal tab page for a provisioned machine (with the WebSocket wiring)", async () => {
    const repo = new SqliteRegistry(":memory:");
    const registry = new RegistryService(repo);
    const m = registry.createDevMachine({ logicalName: "mac-studio", host: "192.168.1.192", user: "karl", enabled: true });
    registry.markProvisioned(m.id, "harness");
    const mcp = new McpRegistrationService({ createServer: vi.fn(), getServers: vi.fn(async () => ({ success: true, servers: [] })) } as never);
    const app = buildApp({ adminToken: TOKEN, registry, mcp });

    const res = await app.inject({ method: "GET", url: "/harness/terminal/mac-studio", headers: auth });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("mac-studio");
    expect(res.body).toMatch(/new WebSocket\(/);
    expect(res.body).toContain("/terminal/mac-studio");
  });

  it("serves xterm.js assets WITHOUT auth (public) so the browser can load them", async () => {
    const { app } = makeApp();
    const js = await app.inject({ method: "GET", url: "/assets/xterm.js" });
    expect(js.statusCode).toBe(200);
    expect(js.headers["content-type"]).toMatch(/javascript/);
    const css = await app.inject({ method: "GET", url: "/assets/xterm.css" });
    expect(css.statusCode).toBe(200);
    // The fit addon ships from our origin too (no CDN), public like xterm.js, so a tab can size its grid.
    const fit = await app.inject({ method: "GET", url: "/assets/xterm-addon-fit.js" });
    expect(fit.statusCode).toBe(200);
    expect(fit.headers["content-type"]).toMatch(/javascript/);
    expect(fit.body).toContain("FitAddon");
    // OSC-52 clipboard (a copy made inside tmux) and the GPU renderer, both from our origin.
    for (const [path, marker] of [["/assets/xterm-addon-clipboard.js", "ClipboardAddon"], ["/assets/xterm-addon-webgl.js", "WebglAddon"]] as Array<[string, string]>) {
      const res = await app.inject({ method: "GET", url: path });
      expect(res.statusCode, path).toBe(200);
      expect(res.headers["content-type"], path).toMatch(/javascript/);
      expect(res.body, path).toContain(marker);
    }
    // The Console's self-hosted text face (Lexend, SIL OFL 1.1; Maestro Console F1, Task 11) is a public
    // asset like the rest — served from our origin, cacheable (build-versioned URL), no Google Fonts request.
    for (const path of ["/assets/lexend-regular.woff2", "/assets/lexend-semibold.woff2"]) {
      const res = await app.inject({ method: "GET", url: path });
      expect(res.statusCode, path).toBe(200);
      expect(res.headers["content-type"], path).toMatch(/^font\/woff2/);
      expect(res.rawPayload.subarray(0, 4).toString("latin1"), path).toBe("wOF2");
      // Policy today: static assets carry no Cache-Control of their own (only console HTML is no-store); the
      // ?b=<build> suffix does the versioning. An explicit `public, max-age, immutable` header for build-versioned
      // assets is a residual for Task 12 — until then the header is absent or, if one is ever set, public.
      const cacheControl = res.headers["cache-control"];
      expect(cacheControl === undefined || String(cacheControl).startsWith("public"), `${path}: Cache-Control ${String(cacheControl)}`).toBe(true);
    }
  });
});

describe("Dev-machines API (via inject)", () => {
  let app: FastifyInstance;
  beforeEach(() => {
    ({ app } = makeApp());
  });

  it("POST creates, GET lists, PUT updates, DELETE removes", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/dev-machines",
      headers: auth,
      payload: { logicalName: "mac-studio", host: "192.168.1.192", user: "karl", enabled: true }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().provisioned).toBe(false); // newly registered, not yet provisioned
    const id = created.json().id as string;

    const list = await app.inject({ method: "GET", url: "/api/dev-machines", headers: auth });
    expect(list.json().some((m: { id: string }) => m.id === id)).toBe(true);

    const upd = await app.inject({
      method: "PUT",
      url: `/api/dev-machines/${id}`,
      headers: auth,
      payload: { host: "192.168.1.250", provisioned: true, sshKeyHandle: "forged" }
    });
    expect(upd.statusCode).toBe(200);
    expect(upd.json().host).toBe("192.168.1.250");
    // provisioned/sshKeyHandle CANNOT be forged via the generic update route (only markProvisioned sets them)
    expect(upd.json().provisioned).toBe(false);
    expect(upd.json().sshKeyHandle).toBe("");

    const del = await app.inject({ method: "DELETE", url: `/api/dev-machines/${id}`, headers: auth });
    expect(del.statusCode).toBe(204);
  });

  it("is admin-guarded (401 without a token)", async () => {
    expect((await app.inject({ method: "GET", url: "/api/dev-machines" })).statusCode).toBe(401);
  });

  it("POST with a raw private key as the handle returns 400 and persists nothing (TM-020)", async () => {
    const before = (await app.inject({ method: "GET", url: "/api/dev-machines", headers: auth })).json().length;
    const res = await app.inject({
      method: "POST",
      url: "/api/dev-machines",
      headers: auth,
      payload: {
        logicalName: "evil",
        host: "10.0.0.1",
        user: "karl",
        enabled: true,
        sshKeyHandle: "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----"
      }
    });
    expect(res.statusCode).toBe(400);
    const after = (await app.inject({ method: "GET", url: "/api/dev-machines", headers: auth })).json().length;
    expect(after).toBe(before);
  });

  it("POST with a malformed host returns 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/dev-machines",
      headers: auth,
      payload: { logicalName: "m", host: "192.168.1.1:22", user: "karl", enabled: true }
    });
    expect(res.statusCode).toBe(400);
  });

  it("PUT cannot mutate logicalName — the immutable identity-binding handle (#14a)", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/dev-machines",
      headers: auth,
      payload: { logicalName: "bound-name", host: "10.0.0.1", user: "karl", enabled: true }
    });
    const id = created.json().id as string;
    const upd = await app.inject({
      method: "PUT",
      url: `/api/dev-machines/${id}`,
      headers: auth,
      payload: { logicalName: "attacker-rebind", host: "10.0.0.2" }
    });
    expect(upd.statusCode).toBe(200);
    expect(upd.json().host).toBe("10.0.0.2"); // host edit applied
    expect(upd.json().logicalName).toBe("bound-name"); // binding handle unchanged
  });
});

describe("MCP-server registration API (via inject, stubbed Peta)", () => {
  it("GET lists, POST registers, DELETE removes — proxying PetaAdminClient", async () => {
    const { app, mcpClient } = makeApp();
    const list = await app.inject({ method: "GET", url: "/api/mcp-servers", headers: auth });
    expect(list.statusCode).toBe(200);
    expect(mcpClient.getServers).toHaveBeenCalled();

    const reg = await app.inject({
      method: "POST",
      url: "/api/mcp-servers",
      headers: auth,
      payload: { serverId: "obsidian", serverName: "Obsidian MCP", endpoint: "10.100.23.90:9000" }
    });
    expect(reg.statusCode).toBe(201);
    expect(mcpClient.createServer).toHaveBeenCalledTimes(1);

    const del = await app.inject({ method: "DELETE", url: "/api/mcp-servers/obsidian", headers: auth });
    expect(del.statusCode).toBe(204);
  });

  it("POST with malformed endpoint -> 400, no Peta call", async () => {
    const { app, mcpClient } = makeApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/mcp-servers",
      headers: auth,
      payload: { serverId: "x", serverName: "X", endpoint: "nope" }
    });
    expect(res.statusCode).toBe(400);
    expect(mcpClient.createServer).not.toHaveBeenCalled();
  });
});

describe("dev-machine form encoding (the Config page posts an HTML form, not JSON)", () => {
  let app: FastifyInstance;
  beforeEach(() => {
    ({ app } = makeApp());
  });

  const postForm = (payload: string) =>
    app.inject({
      method: "POST",
      url: "/api/dev-machines",
      headers: { ...auth, "content-type": "application/x-www-form-urlencoded" },
      payload
    });

  const getMachine = async (name: string) =>
    (await app.inject({ method: "GET", url: "/api/dev-machines", headers: auth }))
      .json().find((x: { logicalName: string }) => x.logicalName === name);

  it("accepts the page's own encoding and stores typed values (form → 303, record stored)", async () => {
    const res = await postForm("logicalName=mac-mini&host=192.168.1.192&port=22&user=karl&enabled=on");
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/admin/config");
    const m = await getMachine("mac-mini");
    expect(m.port).toBe(22);
    expect(m.enabled).toBe(true);
  });

  it("applies the default port when the form leaves the field blank", async () => {
    const res = await postForm("logicalName=blank-port&host=192.168.1.192&port=&user=karl&enabled=on");
    expect(res.statusCode).toBe(303);
    expect((await getMachine("blank-port")).port).toBe(22);
  });

  it("treats an absent checkbox as disabled, not as an error", async () => {
    const res = await postForm("logicalName=unchecked&host=192.168.1.192&port=22&user=karl");
    expect(res.statusCode).toBe(303);
    expect((await getMachine("unchecked")).enabled).toBe(false);
  });

  it("still rejects a genuinely bad port from a form (fail-closed, no write)", async () => {
    const bad = ["0", "65536", "-1", "22.5", "abc", "%2022", "0x16"];
    for (let i = 0; i < bad.length; i++) {
      const res = await postForm(`logicalName=bad-${i}&host=192.168.1.192&port=${bad[i]}&user=karl&enabled=on`);
      expect(res.statusCode, `port=${bad[i]}`).toBe(400);
    }
    const list = await app.inject({ method: "GET", url: "/api/dev-machines", headers: auth });
    expect(list.json()).toHaveLength(0);
  });

  it("leaves JSON bodies strict — a string port is still rejected", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/dev-machines",
      headers: auth,
      payload: { logicalName: "json-string-port", host: "192.168.1.192", port: "22", user: "karl" }
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("user guide at /help", () => {
  let app: FastifyInstance;
  beforeEach(() => {
    ({ app } = makeApp());
  });

  it("serves the guide WITHOUT login — the operator chose an open guide (ruling 2026-08-19)", async () => {
    const res = await app.inject({ method: "GET", url: "/help", headers: { accept: "text/html" } });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
  });

  it("is the real guide, not a stub", async () => {
    const body = (await app.inject({ method: "GET", url: "/help" })).body;
    expect(body).toContain("Pantheon Harness — User Guide");
    expect(body).toContain("What is not built yet"); // the honesty section must survive edits
    expect(body).toContain("Setting up a dev machine");
  });

  it("does not open anything else up: /harness still needs auth", async () => {
    const res = await app.inject({ method: "GET", url: "/harness" });
    expect(res.statusCode).toBe(401);
  });
});

describe("config CRUD form posts redirect instead of dumping JSON (BUGS #21)", () => {
  let app: FastifyInstance;
  beforeEach(() => {
    ({ app } = makeApp());
  });
  const form = (payload: string) => ({
    headers: { ...auth, "content-type": "application/x-www-form-urlencoded" },
    payload
  });

  it("POST /api/backends form → 303 to /admin/config; JSON → 201", async () => {
    const r = await app.inject({ method: "POST", url: "/api/backends", ...form("displayName=b1&kind=local_alden1&endpoint=192.168.1.89:8080&enabled=on") });
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toBe("/admin/config");
    const j = await app.inject({ method: "POST", url: "/api/backends", headers: auth, payload: { displayName: "b2", kind: "local_alden1", endpoint: "192.168.1.89:8080", enabled: true } });
    expect(j.statusCode).toBe(201);
    expect(j.json().displayName).toBe("b2");
  });

  it("POST /api/service-endpoints form → 303; JSON → 201", async () => {
    const r = await app.inject({ method: "POST", url: "/api/service-endpoints", ...form("displayName=e1&key=gitea&endpoint=10.100.23.76:3000&enabled=on") });
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toBe("/admin/config");
  });

  it("POST /api/dev-machines form → 303; JSON → 201 (unchanged)", async () => {
    const r = await app.inject({ method: "POST", url: "/api/dev-machines", ...form("logicalName=m1&host=192.168.1.192&port=22&user=karl&enabled=on") });
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toBe("/admin/config");
  });

  it("POST /api/mcp-servers form → 303", async () => {
    const r = await app.inject({ method: "POST", url: "/api/mcp-servers", ...form("serverId=s1&serverName=S1&endpoint=10.100.23.90:9000") });
    expect(r.statusCode).toBe(303);
    expect(r.headers.location).toBe("/admin/config");
  });
});

describe("backend/service-endpoint Enabled checkbox is honoured (BUGS #18)", () => {
  let app: FastifyInstance;
  let registry: RegistryService;
  beforeEach(() => {
    const repo = new SqliteRegistry(":memory:");
    seedDefaults(repo);
    registry = new RegistryService(repo);
    const mcp = new McpRegistrationService({ createServer: vi.fn(), getServers: vi.fn(async () => ({ success: true, servers: [] })) } as never);
    app = buildApp({ adminToken: TOKEN, registry, mcp });
  });
  const form = (p: string) => ({ headers: { ...auth, "content-type": "application/x-www-form-urlencoded" }, payload: p });

  it("ticked checkbox on a backend form saves enabled:true", async () => {
    await app.inject({ method: "POST", url: "/api/backends", ...form("displayName=on1&kind=local_alden1&endpoint=192.168.1.89:8080&enabled=on") });
    expect(registry.listBackends().find((b) => b.displayName === "on1")!.enabled).toBe(true);
  });
  it("absent checkbox on a backend form saves enabled:false", async () => {
    await app.inject({ method: "POST", url: "/api/backends", ...form("displayName=off1&kind=local_alden1&endpoint=192.168.1.89:8080") });
    expect(registry.listBackends().find((b) => b.displayName === "off1")!.enabled).toBe(false);
  });
  it("ticked checkbox on a service-endpoint form saves enabled:true", async () => {
    await app.inject({ method: "POST", url: "/api/service-endpoints", ...form("displayName=se1&key=gitea&endpoint=10.100.23.76:3000&enabled=on") });
    expect(registry.listServiceEndpoints().find((e) => e.displayName === "se1")!.enabled).toBe(true);
  });
});

// BUGS #85: an unexpected 500 writes ONE error line `http.internal_error` — the error's class and code only (D13 L6,
// triage 14 L12), the method, the matched route PATTERN, the status and the request id — never its message, a stack,
// the raw path, the body or a header. The 4xx branches stay unlogged and their bodies unchanged.
describe("unexpected 500s are logged without the error's text (BUGS #85)", () => {
  interface Line {
    readonly level: "info" | "warn" | "error";
    readonly obj: Record<string, unknown>;
    readonly msg: string | undefined;
  }
  const capture = (): { log: PollerLogger; lines: Line[] } => {
    const lines: Line[] = [];
    const at =
      (level: Line["level"]) =>
      (a: object | string, msg?: string): void => {
        lines.push(typeof a === "string" ? { level, obj: {}, msg: a } : { level, obj: a as Record<string, unknown>, msg });
      };
    return { log: { info: at("info"), warn: at("warn"), error: at("error") }, lines };
  };
  const CARD = `pk1_${"ef".repeat(32)}`;
  const appWith = (log: PollerLogger): FastifyInstance => {
    const repo = new SqliteRegistry(":memory:");
    seedDefaults(repo);
    const mcp = new McpRegistrationService({ createServer: vi.fn(), getServers: vi.fn(async () => ({ success: true, servers: [] })) } as never);
    const app = buildApp({ adminToken: TOKEN, registry: new RegistryService(repo), mcp, log });
    app.get("/api/boom/:name", async () => {
      throw Object.assign(new TypeError(`upstream 10.9.8.7:8443 refused ${CARD}`), { code: "EBOOM" });
    });
    return app;
  };

  it("a throwing route answers 500 internal_error and writes exactly one error line: class, code, method, route pattern, status, correlation id", async () => {
    const { log, lines } = capture();
    const app = appWith(log);
    const res = await app.inject({ method: "GET", url: "/api/boom/raw-path-marker?q=hunter2-query", headers: { ...auth, "x-probe": "header-marker" } });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "internal_error" });
    expect(lines).toEqual([
      {
        level: "error",
        msg: "http internal error",
        obj: { event: "http.internal_error", errName: "TypeError", errCode: "EBOOM", method: "GET", route: "/api/boom/:name", status: 500, correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/) }
      }
    ]);
    const all = JSON.stringify(lines);
    for (const leak of [CARD, "10.9.8.7", "upstream", "refused", "raw-path-marker", "hunter2-query", "header-marker", TOKEN, "at "]) expect(all).not.toContain(leak);
  });

  it("a logger that throws cannot break the 500 answer", async () => {
    const boom = (): never => {
      throw new Error("logger down");
    };
    const app = appWith({ info: boom, warn: boom, error: boom });
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const res = await app.inject({ method: "GET", url: "/api/boom/x", headers: auth });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: "internal_error" });
      const written = stderr.mock.calls.map((c) => String(c[0])).join("");
      expect(written).toContain('"event":"http.internal_error"');
      expect(written).toContain('"loggerFailed":true');
      expect(written).not.toContain(CARD);
    } finally {
      stderr.mockRestore();
    }
  });

  it("the 4xx branches write no line and keep their bodies: ValidationError 400, a malformed JSON body 400, a non-UTF-8 body 400, an over-limit body 413", async () => {
    const { log, lines } = capture();
    const app = appWith(log);
    const invalid = await app.inject({ method: "POST", url: "/api/backends", headers: auth, payload: { displayName: "A", kind: "local_alden1", endpoint: "no-port", enabled: true } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toEqual({ error: "validation_error", detail: "malformed endpoint (expected host:port): no-port" });
    const malformed = await app.inject({ method: "POST", url: "/api/backends", headers: { ...auth, "content-type": "application/json" }, payload: "{nope" });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({ error: "bad_request" });
    const json = { ...auth, "content-type": "application/json" };
    const notUtf8 = await app.inject({ method: "POST", url: "/api/backends", headers: json, payload: Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x7d]) });
    expect(notUtf8.statusCode).toBe(400);
    expect(notUtf8.json()).toEqual({ error: "invalid_utf8" });
    const tooBig = await app.inject({ method: "POST", url: "/api/backends", headers: json, payload: Buffer.alloc(1024 * 1024 + 16, 0x20) });
    expect(tooBig.statusCode).toBe(413);
    expect(tooBig.json()).toEqual({ error: "payload_too_large" });
    expect(lines).toEqual([]);
  });
});

// Identity slice 1: with the console wired, a sign-in starts a refresh of every machine's generated Projects.md
// (design §7.3: "regenerated … at sign-in"). It is started, never awaited, and can never change or break the sign-in.
describe("sign-in renews the directory file when the console is wired (identity slice 1)", () => {
  const PASSWORD = "correct-horse-battery-staple";
  interface Line {
    readonly level: "info" | "warn" | "error";
    readonly obj: Record<string, unknown>;
    readonly msg: string | undefined;
  }
  const capture = (): { log: PollerLogger; lines: Line[] } => {
    const lines: Line[] = [];
    const at =
      (level: Line["level"]) =>
      (a: object | string, msg?: string): void => {
        lines.push(typeof a === "string" ? { level, obj: {}, msg: a } : { level, obj: a as Record<string, unknown>, msg });
      };
    return { log: { info: at("info"), warn: at("warn"), error: at("error") }, lines };
  };
  const consoleApp = (directory: DirectoryRefresher, log?: PollerLogger): FastifyInstance => {
    const repo = new SqliteRegistry(":memory:");
    seedDefaults(repo);
    const registry = new RegistryService(repo);
    const mcp = new McpRegistrationService({ createServer: vi.fn(), getServers: vi.fn(async () => ({ success: true, servers: [] })) } as never);
    const store = new SqliteConsoleStore();
    const exec = vi.fn(async () => ({ code: 0, stdout: "", stderr: "" }));
    const quiet = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const poller = createConsolePoller({ registry, exec: exec as never, store, settings: DEFAULT_CONSOLE_SETTINGS, log: quiet });
    return buildApp({
      adminToken: TOKEN,
      registry,
      mcp,
      operatorPassword: PASSWORD,
      sessions: new SessionStore(),
      ...(log ? { log } : {}),
      console: { store, poller, settings: { ok: true, settings: DEFAULT_CONSOLE_SETTINGS }, exec: exec as never, mask: (t: string) => t, stepUp: new StepUpWindow(), log: quiet, directory }
    });
  };
  const signIn = (app: FastifyInstance, password: string) =>
    app.inject({ method: "POST", url: "/login", headers: { "content-type": "application/x-www-form-urlencoded" }, payload: `password=${encodeURIComponent(password)}` });

  it("a sign-in starts refreshAll once and answers the redirect without waiting for it to finish", async () => {
    let finish: () => void = () => undefined;
    const refreshAll = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const app = consoleApp({ refresh: vi.fn(async () => "written" as const), refreshAll });
    const res = await signIn(app, PASSWORD);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe("/harness");
    expect(refreshAll).toHaveBeenCalledTimes(1);
    finish();
  });

  it("a wrong passphrase starts nothing", async () => {
    const refreshAll = vi.fn(async () => undefined);
    const app = consoleApp({ refresh: vi.fn(async () => "written" as const), refreshAll });
    expect((await signIn(app, "wrong")).statusCode).toBe(401);
    expect(refreshAll).not.toHaveBeenCalled();
  });

  it("a refresh that rejects later is one warn line with the error's class — never an unhandled rejection, never the error's text", async () => {
    const { log, lines } = capture();
    const refreshAll = vi.fn(async () => {
      throw new RangeError("karl@192.168.1.192 detail");
    });
    const app = consoleApp({ refresh: vi.fn(async () => "written" as const), refreshAll }, log);
    expect((await signIn(app, PASSWORD)).statusCode).toBe(302);
    await new Promise((resolve) => setImmediate(resolve));
    expect(lines.filter((l) => l.level === "warn")).toEqual([
      { level: "warn", msg: "console directory: the refresh at sign-in failed", obj: { event: "console.directory_refresh_all_failed", errName: "RangeError" } }
    ]);
    expect(JSON.stringify(lines)).not.toContain("detail");
  });

  it("a refresher that throws at once is the sign-in hook's warn line, and the sign-in stands", async () => {
    const { log, lines } = capture();
    const refreshAll = vi.fn(() => {
      throw new TypeError("boom");
    });
    const app = consoleApp({ refresh: vi.fn(async () => "written" as const), refreshAll: refreshAll as never }, log);
    const res = await signIn(app, PASSWORD);
    expect(res.statusCode).toBe(302);
    expect(res.cookies.find((c) => c.name === "pantheon_session")).toBeDefined();
    expect(lines.filter((l) => l.level === "warn").map((l) => l.obj)).toEqual([
      { event: "auth.sign_in_hook_failed", errName: "TypeError", correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/) as string }
    ]);
  });
});
