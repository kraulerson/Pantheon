/**
 * Operator browser auth (#9, PROJECT_BIBLE §7 tier-1). Control-plane-native login: the operator
 * passphrase mints a server-side session whose id rides in an httpOnly, SameSite=Lax cookie. The
 * guard accepts that cookie OR the admin bearer token, so browsers (which can't set an Authorization
 * header — including on the same-origin WebSocket handshake) authenticate by cookie, while scripts
 * keep using the bearer. The D6 privileged step-up (passkey/WebAuthn) is a separate future layer.
 *
 * Logging (BUGS #79): a sign-in is one info line `auth.login` (`outcome: "signed_in"`, the HASHED session id), a
 * refused sign-in one warn line `auth.login` (`outcome: "refused"`, `reason: "wrong_password" | "no_password"`), a
 * sign-out one info line `auth.logout` (the hashed id when a cookie came, and whether it named a live session). The
 * request id is the correlation id. Never the password tried, never the session id (`sessionIdHash`, as
 * `console.step_up` does it).
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { requestBase, withBase } from "../base-path.js";
import { pageHead } from "../theme.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AdminGuard } from "../app.js";
import { SessionStore } from "./session.js";
import { sessionIdHash } from "./step-up.js";
import { STDERR_LOGGER, writeLog, type PollerLogger } from "../../console/poller.js";

export const SESSION_COOKIE = "pantheon_session";
/** Routes reachable while logged out (added to the app's guard exemptions). */
export const AUTH_PUBLIC_PATHS: readonly string[] = ["/login", "/logout"];

/** Constant-time compare of two secrets via fixed-length digests (no length leak). */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function parseSessionCookie(cookieHeader: string | undefined): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === SESSION_COOKIE) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/**
 * Cookie scope = the mount (audit 2026-08-27 F2): under the chat address the console lives at
 * `/harness`, so the cookie is scoped there and never rides on LibreChat's own `/`, `/api/*`
 * requests — the chat backend must not receive an admin-tier session id. Root mount → `/`.
 */
const cookiePath = (base: string): string => (base === "" ? "/" : base);

function setCookie(reply: FastifyReply, value: string, maxAgeSec: number, secure: boolean, path: string): void {
  const attrs = [`${SESSION_COOKIE}=${value}`, "HttpOnly", "SameSite=Lax", `Path=${path}`, `Max-Age=${maxAgeSec}`];
  if (secure) attrs.push("Secure");
  reply.header("set-cookie", attrs.join("; "));
}

/**
 * Admin-tier guard accepting EITHER the admin bearer token OR a valid operator session cookie.
 * Mirrors the bearer semantics (wrong bearer → 403) so existing API behavior is unchanged; a
 * missing/!valid credential → 401 (the onRequest hook turns that into a /login redirect for browsers).
 */
export function operatorGuard(adminToken: string, sessions?: SessionStore): AdminGuard {
  return (req: FastifyRequest) => {
    const header = req.headers.authorization;
    if (typeof header === "string" && header.startsWith("Bearer ")) {
      const presented = header.slice("Bearer ".length);
      const ab = Buffer.from(presented);
      const bb = Buffer.from(adminToken);
      if (ab.length === bb.length && timingSafeEqual(ab, bb)) return { ok: true };
      return { ok: false, status: 403, reason: "invalid_token" };
    }
    if (sessions) {
      const sid = parseSessionCookie(req.headers.cookie);
      if (sid && sessions.validate(sid)) return { ok: true };
    }
    return { ok: false, status: 401, reason: "unauthenticated" };
  };
}

function renderLoginPage(error = false, base = ""): string {
  return `<!DOCTYPE html>
<html lang="en" data-base="${base.replace(/"/g, "&quot;")}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pantheon Harness — Login</title>
${pageHead(base)}
<style>body{max-width:24rem;margin:4rem auto;padding:0 1rem}label{display:block;margin:.5rem 0}input{width:100%;box-sizing:border-box}</style></head>
<body>
<h1>Pantheon Harness</h1>
${error ? `<p role="alert" class="banner"><strong>[!] Incorrect password.</strong></p>` : ""}
<form method="post" action="${withBase(base, "/login")}">
  <label>Operator password <input type="password" name="password" autocomplete="current-password" autofocus required></label>
  <button type="submit">Log in</button>
</form>
</body>
</html>`;
}

export interface AuthRoutesOptions {
  readonly operatorPassword: string;
  readonly sessions: SessionStore;
  /** Add the `Secure` cookie attribute (set true when served over HTTPS). */
  readonly secureCookies?: boolean;
  readonly sessionTtlSec?: number;
  /** Structured logger for the sign-in / sign-out lines (BUGS #79); default {@link STDERR_LOGGER}. */
  readonly log?: PollerLogger;
  /**
   * Called once for each sign-in, after the session exists (identity slice 1: the directory files are renewed at
   * sign-in). It is started, never awaited, and cannot change the answer: a throw is one `auth.sign_in_hook_failed`
   * warn line with the error's class, and the redirect goes out as it would have.
   */
  readonly onSignIn?: () => void;
}

/** Mount the public /login (GET form, POST authenticate) and /logout routes. */
export function registerAuthRoutes(app: FastifyInstance, opts: AuthRoutesOptions): void {
  const ttl = opts.sessionTtlSec ?? 12 * 60 * 60;
  const log = opts.log ?? STDERR_LOGGER;

  app.get("/login", async (req, reply) => {
    reply.type("text/html").send(renderLoginPage(false, requestBase(req)));
  });

  app.post("/login", async (req, reply) => {
    const password = (req.body as { password?: unknown } | undefined)?.password;
    if (typeof password !== "string" || !timingSafeEqualStr(password, opts.operatorPassword)) {
      const reason = typeof password === "string" ? "wrong_password" : "no_password";
      writeLog(log, "warn", { event: "auth.login", outcome: "refused", reason, correlationId: req.id }, "operator sign-in refused");
      reply.code(401).type("text/html").send(renderLoginPage(true, requestBase(req)));
      return;
    }
    const id = opts.sessions.create();
    writeLog(log, "info", { event: "auth.login", outcome: "signed_in", sessionIdHash: sessionIdHash(id), correlationId: req.id }, "operator signed in");
    if (opts.onSignIn !== undefined) {
      try {
        opts.onSignIn();
      } catch (err) {
        // The class only: an error's own text may name a machine account or a path.
        writeLog(log, "warn", { event: "auth.sign_in_hook_failed", errName: err instanceof Error ? err.name : typeof err, correlationId: req.id }, "sign-in hook failed");
      }
    }
    setCookie(reply, id, ttl, opts.secureCookies ?? false, cookiePath(requestBase(req)));
    reply.redirect(withBase(requestBase(req), "/harness"));
  });

  app.post("/logout", async (req, reply) => {
    const sid = parseSessionCookie(req.headers.cookie);
    const who = sid ? { sessionIdHash: sessionIdHash(sid), hadSession: opts.sessions.validate(sid) } : { hadSession: false };
    if (sid) opts.sessions.destroy(sid);
    writeLog(log, "info", { event: "auth.logout", ...who, correlationId: req.id }, "operator signed out");
    // Cleared with the SAME Path it was set with, or the browser keeps the cookie.
    setCookie(reply, "", 0, opts.secureCookies ?? false, cookiePath(requestBase(req)));
    reply.redirect(withBase(requestBase(req), "/login"));
  });
}
