# Feature Reference

<!--
  This document is a living index of all features built during Phase 2.
  Update at Step 2.5 of every Build Loop iteration alongside the CHANGELOG and Bible.
  Purpose: Give someone a quick orientation to what the app does without reading the Bible.
  For detailed analysis, follow the links to ADRs and interface docs.
-->

## Feature 1: DevMachine Registry (Claude-CLI SSH targets)

**Phase Built:** 2
**Status:** Complete
**Summary:** Registers and manages the dev machines that a Claude-CLI SSH-terminal tab connects to
(ADR-0005). Each DevMachine is referenced by an immutable `logicalName` so an identity's binding
survives an IP change (#14a); the SSH key lives in vault custody and is referenced only by an
opaque handle that the registry never accepts as raw key material and never displays (TM-020/#14b).
This is sub-task (a) of Task #16 — the foundation the provisioning flow and SSH broker build on.
**Key Interfaces:** `src/registry/{types,service,sqlite-repository}.ts`,
`src/http/app.ts` (`/api/dev-machines`), `src/http/config-page.ts` (Dev Machines section).
**Related ADRs:** ADR-0005 (Claude-CLI sessions are persistent web SSH-terminal tabs).
**Test Coverage:** Unit (`devmachine-registry.test.ts`, `config-page-devmachines.test.ts`),
Integration via Fastify inject (`http-app.test.ts` — Dev-machines API incl. admin-guard, custody
rejection, and #14a immutability boundary).
**Known Limitations:** Provisioning (`ssh-copy-id` + key custody) and the SSH→PTY→WebSocket broker
are later sub-tasks (b/c); `provisioned` is set by that flow. No live SSH yet.

---

## Feature 2: Claude-CLI SSH Backend (custody · provisioning · connection)

**Phase Built:** 2
**Status:** Complete (backend; WebSocket bridge + xterm.js frontend are later sub-tasks)
**Summary:** The server-side machinery for a Claude-CLI SSH-terminal tab (ADR-0005). Custodies the
harness's own SSH keypair on the Pantheon host (private key `0600`, resolved by opaque handle at
connect time, never to the browser/logs — TM-020/#14b); provisions a dev machine once via
`ssh-copy-id` (operator types the password once) and records it; then opens **key-only** ssh2
connections that bring up a remote PTY and expose a reconnectable `TerminalSession`. Ships a
`provision-devmachine` CLI and a guided `install-debian.sh` for fresh-VM setup.
Non-interactive commands (console probe, tmux listing, delivery, session create, expand) share ONE persistent
connection per machine, each on its own exec channel (BUGS #86, ADR-0011, `src/devmachine/connection-pool.ts`); it is
closed whenever the machine is disabled, removed, re-provisioned or re-addressed, or its key changes. Terminal tabs
keep their own connections.
**Key Interfaces:** `src/devmachine/{custody,provisioning,connection,runner,keygen,provision-and-record}.ts`
(barrel `src/devmachine/index.ts`), `src/cli/provision-devmachine.ts`, `scripts/install-debian.sh`.
**Related ADRs:** ADR-0005.
**Test Coverage:** Unit (custody, provisioning orchestration, connection lifecycle with a mocked
ssh2 client, child_process runner, ssh-keygen generator [guarded], provision-and-record, CLI usage);
guarded live SSH round-trip (`devmachine-ssh.live.integration.test.ts`, opt-in via `PANTHEON_LIVE_SSH_*`).
**Known Limitations:** WebSocket/PTY bridge and the xterm.js terminal tab + harness frame (sub-tasks
c/d/e) are not built yet. Host-key verification is trust-on-first-use (LAN MVP; pinning is a
hardening follow-up). Live provisioning requires the operator at the keyboard.

---

## Feature 3: Claude-CLI Terminal WebSocket Bridge

**Phase Built:** 2
**Status:** Complete (backend + route; xterm.js tab + harness frame are sub-tasks d/e)
**Summary:** Bridges a browser xterm.js terminal to a remote SSH PTY (ADR-0005 §9 C.6). A
`ManagedTerminal` wraps the SSH `TerminalSession` with bounded scrollback and an attach/detach
lifecycle so a dropped WebSocket does not kill the shell at once — a client that reconnects with the
session id within 2 minutes reattaches to the live session (replaying recent scrollback); after that
the SSH session is ended (BUGS #49, 2026-11-15). A reloaded page (the id without an output position) onto a
terminal opened with a remote command (tmux) is not reattached: the same machine and command are dialled afresh
and the old terminal ends with cause `replaced`, so tmux sets the new browser terminal up again (BUGS #100,
2026-12-17). An EXPLICIT tab close (`{t:"c"}`, BUGS #33,
2026-08-25) ends the session immediately, a browser that leaves while the SSH dial is in flight has
its session ended as soon as the dial completes, and one terminal has one client at a time (a
replaced client is told its view ended). The `attachSocket` bridge speaks a small JSON frame
protocol and forwards **only** operator keystrokes to the PTY (never recalled `trusted:false`
content — closes the TM-020 RCE concern). `openTerminalForMachine` fails closed on
unknown/unprovisioned/disabled machines before dialing. Exposed as `GET /terminal/:logicalName`.
**UAT-7 (2026-12-07, BUGS #96 and #99):** the scrollback sent to every client after the first is marked
`replay: true`, output a reconnecting page missed is marked `missed: true`, and the page sends nothing to the
PTY while it draws either, so a browser terminal no longer answers tmux's attach-time queries a second time or
too late. A replay is drawn without resetting the terminal and the remote is made to repaint (a size change and
back), so tmux's own setup (alternate screen, bracketed paste) survives. The ready frame carries `pos` (the output
position the client counts from) and `hb` (the heartbeat, 15 s); a reconnecting page asks with
`?session=<id>&from=<n>` and gets exactly the output it missed, or the whole scrollback as a replay when
it is further behind than the scrollback reaches. An open socket gets `{t:"h"}` every
15 s and an immediate one in answer to a probe `{t:"p"}`. The route logs `terminal.attached`,
`terminal.detached` (with the close code) and `terminal.ended` (with the cause). The page side
(`pantheonOpenTerminal` in `src/http/terminal-client.ts`, used by the console, the harness tabs and the
standalone terminal page) reconnects with backoff and treats three missed beats or an unanswered probe
as a lost connection.
**Key Interfaces:** `src/devmachine/terminal-gateway.ts`, `src/http/routes/terminal.ts`, `src/http/terminal-client.ts`.
**Related ADRs:** ADR-0005.
**Test Coverage:** Unit (`terminal-gateway.test.ts` — scrollback, attach/detach reconnect, frame
parsing, registry eviction, openTerminal fail-closed); integration (`terminal-route.test.ts` — real
in-process WebSocket via `injectWS`: ready frame, input→PTY, PTY output→client, unprovisioned error).
**Known Limitations:** The xterm.js terminal tab + harness frame (d/e) are not built. The route must
be mounted behind the #9/admin guard; browser WS auth (cookie/ticket) is wired in sub-task (e). Live
end-to-end against a real machine is covered by the deferred live UAT.

---

## Feature 4: Harness Frame + xterm.js Terminal Tab

**Phase Built:** 2
**Status:** Complete (server-rendered UI + routes; live/visual verification is in the deferred UAT)
**Summary:** The top-level harness UI (ADR-0005 §9 C.1/C.6, amends ADR-0001) — a **single-page tabbed
shell** behind #9 auth. New Session (AI SYSTEM × IDENTITY) and per-machine shortcuts open Claude-CLI
terminals as **in-app, closeable, switchable tabs** (not new browser windows); each tab embeds an
xterm terminal + its own WebSocket to the broker (by logicalName, #14a), and closing a tab disconnects
it. Colorblind-safe state labels; xterm.js served from the control-plane's own origin; the SSH key
never reaches the browser; dynamic values escaped (HTML) or set via `textContent` (JS). Tab behavior
is jsdom-tested (`harness-shell.test.ts`). [The standalone `/harness/terminal/:name` page +
`terminal-tab.ts` also remain for direct links.]
**Key Interfaces:** `src/http/harness-frame.ts`, `src/http/terminal-tab.ts`, `src/http/routes/harness.ts`
(routes `/harness`, `/harness/terminal/:logicalName`, public `/assets/xterm.*`).
**Related ADRs:** ADR-0005.
**Test Coverage:** Unit (`harness-frame.test.ts`, `terminal-tab.test.ts` — popup, routing, the four
states, colorblind tokens, HTML/JS escaping); integration (`http-app.test.ts` — guarded pages, public
assets, populated terminal tab).
**Known Limitations:** Interactive behavior (xterm rendering, reconnect, state transitions) is verified
in the deferred live browser UAT, not unit tests. Browser session auth (cookie/ticket from #9 login)
and a CSP are tracked follow-ups for the #9 integration; the guard is currently bearer-token.

---

## Feature 5: Runnable Server Entrypoint + register-devmachine CLI

**Phase Built:** 2
**Status:** Complete
**Summary:** Makes the control-plane runnable. `createServer`/`configFromEnv` compose every piece —
registry, Config page, harness frame, the Claude-CLI terminal WebSocket (key-only via custody), and
the public xterm assets — into one Fastify app, with an `npm start` entrypoint that listens. It fails
closed without `ADMIN_API_TOKEN`, and the terminal WS route inherits the admin guard. The
`register-devmachine` CLI inserts a DevMachine row directly (via the same validated write path) so an
operator can register a machine and provision it without first standing up the guarded API.
**Key Interfaces:** `src/server.ts` (`npm start`), `src/cli/register-devmachine.ts`.
**Related ADRs:** ADR-0005.
**Test Coverage:** Unit (`register-cli.test.ts` — arg parsing); integration (`server.test.ts` — harness
behind auth, public assets, registry round-trip + terminal tab, guarded WS route, missing-token
rejection); manual smoke test (server boots, `/harness` 401→200, assets 200).
**Known Limitations:** The chat pre-processor (`/v1/chat/completions`) is not mounted by the entrypoint
yet. Browser/WS session auth and TLS/bind-host are deployment follow-ups (the guard is bearer-token).

---

## Feature 6: Operator Browser Auth (#9)

**Phase Built:** 2
**Status:** Complete (tier-1 UI auth; D6 passkey step-up remains a separate future layer)
**Summary:** The #9 UI auth gate (§7 tier-1) as a control-plane-native operator login, since LibreChat
isn't deployed to delegate to. The operator passphrase mints a 256-bit server-side session carried in
an httpOnly/SameSite=Lax cookie; the admin guard accepts that cookie OR the admin bearer. This lets a
**browser** authenticate the harness pages and — critically — the same-origin **terminal WebSocket**,
which can't carry an Authorization header. Logged-out browser navigations redirect to `/login`;
`/logout` invalidates the session server-side.
**Key Interfaces:** `src/http/auth/session.ts`, `src/http/auth/operator-auth.ts`, `src/http/app.ts`
(guard + `/login`/`/logout` + redirect), `src/server.ts` (`PANTHEON_OPERATOR_PASSWORD`).
**Related ADRs:** ADR-0005; PROJECT_BIBLE §7.
**Test Coverage:** Unit (`session-auth.test.ts` — id entropy, TTL/expiry, logout); integration
(`browser-auth.test.ts` — login form, wrong/right password, cookie-authed page, HTML redirect vs API
401, bearer still works, logout); manual live (login → cookie → real terminal WS round-trip; unauth WS
rejected).
**Known Limitations:** `Secure` cookie + `wss://` require TLS (set `PANTHEON_SECURE_COOKIES=true` behind
the reverse proxy); no login rate-limiting or CSRF token yet (SameSite=Lax is the current CSRF
control); in-memory sessions reset on restart. The D6 privileged step-up (passkey/WebAuthn) is unbuilt.

## Feature 7: Dev-Machine Enrollment from the UI (password bootstrap)

**Phase Built:** 2
**Status:** Complete
**Summary:** Turns "register a machine" into a job that finishes where it starts. Registering only
records where a machine is; it becomes usable when the harness public key is installed on it, and
that step used to need `ssh-copy-id` — which prompts on a TTY, so the operator had to run a command
on their own machine. The Configuration page now shows a Provision form for any unprovisioned
machine: it takes the target's password, and the server opens ONE password-authenticated ssh2
connection, appends the harness PUBLIC key to `authorized_keys` (idempotently, guarded by
`grep -qxF`), then proves the result by reconnecting KEY-ONLY before recording `provisioned`.
A failed enrollment leaves the row untouched rather than half-recorded.

**Security posture:** the password is request-scoped — never persisted, logged, echoed into any
response (including errors, which are rewritten rather than forwarded), or placed on a remote
command line. The private key never leaves custody (TM-020); only the public half is installed, and
it is validated against a strict OpenSSH grammar before being interpolated into the remote command.
Known gap: no host-key verification on either SSH path (BUGS #17).

**Interfaces:** `POST /api/dev-machines/:id/provision` (admin-guarded; form post → 303 back to
`/admin/config`, JSON post → the updated record).
**Code:** `src/devmachine/enrollment.ts`, `src/devmachine/enrollment-ssh.ts`,
`src/http/routes/enrollment.ts`, `src/http/config-page.ts`.
**Tests:** `test/devmachine-enrollment.test.ts`, `test/enrollment-route.test.ts`,
`test/config-page-devmachines.test.ts`.
**Audit:** `docs/security-audits/devmachine-ui-enrollment-security-audit.md`.

---

## Feature 8: tmux-aware Launcher (live tmux session listing + attach)

**Phase Built:** 2 — M1 (terminal plane), task 1
**Status:** Complete
**Summary:** The harness launch bar asks each ready dev machine for its LIVE tmux sessions and shows
one button per session (`<machine> · <session>`) that opens a terminal tab already attached to that
session, plus a "+ tmux session" attach-or-create form — so a long-running Claude session survives
closing the tab and can be picked up again from any browser. Listing runs `tmux list-sessions` over
the same key-only SSH path as the terminal (10 s timeout, output cap, connection always closed); a tab
runs `tmux attach-session -t =<name>` (exact match) or `tmux new-session -A -s <name>` on the PTY
instead of a login shell. Session names are allow-listed before any remote command exists (server)
and again before any button is offered (client). Ruled design (2026-08-20): live-list, not a
per-machine field. `tmux` is resolved via an absolute-path PATH prefix (`/opt/homebrew/bin` first).
**Key Interfaces:** `src/devmachine/tmux.ts` (allow-list, command builders, parser, labeled results),
`src/devmachine/connection.ts` (`runRemoteCommand`; `connectTerminal` `command` option),
`src/devmachine/terminal-gateway.ts` (`resolveConnectableMachine`),
`src/http/routes/harness.ts` (`GET /harness/tmux/:logicalName` → `{ machine, state, … }`),
`src/http/routes/terminal.ts` (`?tmux=<name>[&create=1]`), `src/http/harness-frame.ts` (launch bar +
client). Wired in `src/server.ts` (`AppOptions.tmux`).
**Related ADRs:** ADR-0005; ruling A-2 (APPROVAL_LOG 2026-08-20); attach-or-create line from
`docs/2026-07-09-deployment-topology-container-tmux.md` §4.
**Test Coverage:** Unit (`devmachine-tmux.test.ts`, `devmachine-connection.test.ts`); route
integration via Fastify inject / injectWS (`harness-tmux-route.test.ts`, `terminal-route.test.ts`);
render + jsdom behavior (`harness-frame.test.ts`, `harness-shell.test.ts`).
**Known Limitations:** the list is a snapshot (results are cached ~3 s per machine, at most 4
dials in flight, one request per machine at a time; Refresh re-reads; the list re-reads itself a few
seconds after you create a session); attaching to a session that ended after listing fails with a
labeled error rather than silently creating one; names outside the allow-list (or longer than 64
characters) are shown but not attachable (rename on the machine); at most 100 sessions are listed
(labelled "list truncated"); host-key verification is still TOFU on this path too (BUGS #17).

---

## Feature 9: Scoped Session Keycard (read-only machine door for CLI sessions)

**Phase Built:** 2 — M1 (terminal plane), task 2 (TP-3)
**Status:** Complete
**Summary:** A Claude-CLI session can hold a **keycard** — a narrow, deny-by-default credential
(`usage:read | approvals:read | sessions:read`, a closed enum with no write or management scope to
grant) that opens exactly one door, `/keycard/v1/*`, and nothing else. The door is its own auth
domain: the operator cookie is ignored there, the admin bearer is rejected there, and a keycard is
rejected on every admin route. The server stores only `SHA-256(token)`; the raw `pk1_…` token is
shown once at mint (JSON, or a no-store HTML page from the Configuration form). Revocation and
expiry (default 90 d, max 365) fail closed on the next call; uses and denies are counted per card
and shown on the Configuration page, alongside door-wide refused-attempt / rate-limited counters.
Approvals read through a keycard are reference-only (D8) and bounded (10 s, 200 items, 256 chars).
60 calls / minute / card plus a door-wide pre-auth budget (120 refusals / minute). The form mint is
Post/Redirect/Get to a one-shot token page; every admin-surface form is protected against same-site
CSRF by a `Sec-Fetch-Site` check.
**Key Interfaces:** `src/keycard/{types,service,sqlite-store}.ts`, `src/http/auth/keycard-guard.ts`
(`KEYCARD_PREFIX`, guard), `src/http/routes/keycard.ts` (`GET /keycard/v1/{whoami,usage,approvals,
sessions}`; admin `GET|POST /api/keycards`, `POST /api/keycards/:id/revoke`), `src/http/app.ts`
(guard dispatch, `AppOptions.keycards` / `sessionLedger`), `src/http/config-page.ts` (Session
Keycards section), `src/session/sqlite-store.ts` (`list()`), `src/server.ts` (wiring;
`PANTHEON_SESSION_DB`).
**Related ADRs:** ADR-0008; `docs/machine-auth-design.md`; ruling TP-3 (APPROVAL_LOG 2026-08-20).
**Test Coverage:** Unit (`keycard-service.test.ts` against the real SQLite store); route integration
(`keycard-routes.test.ts` — auth-domain separation, scope matrix, D8 projection, no management route
at any scope, rate cap, admin mint/list/revoke, one-time token page); render
(`config-page-keycards.test.ts`, `config-page-interactivity.test.ts` — Revoke confirm); wiring
(`server.test.ts`); `session-store.test.ts` (`list()`). Audit remediation adds 27 tests.
**Known Limitations:** `usage:read` answers a labelled 503 until the M2 usage ledger exists; per-call
audit entries arrive with the M2 step-04 audit work (counters only for now); no automatic rotation
(mint new + revoke old); the door rides the admin service behind the same internal-DNS Caddy
entrance (design's internal-network bind not applied — CLI sessions live on LAN dev machines).

---

## Feature 10: Unified Pending-Approvals Inbox (every session, reference-only)

**Phase Built:** 2 — M1 (terminal plane), task 3 (TP-2 amendment)
**Status:** Complete (read-only; resolution arrives with M2 C.3)
**Summary:** One admin-surface page, `GET /admin/approvals` (linked as **Approvals** in the harness
chrome), that lists every approval waiting in Peta's durable queue across ALL sessions and identities.
Each row is a reference only (D8): identity, tool, target, age in words, status, ref — never
arguments, diff or payload. The read asks Peta for `PENDING` items only and walks its pages (bounded:
one timeout for the whole walk, 10 pages, 200 items, duplicates dropped, a no-progress page ends the
walk) — never just the first unfiltered page; hostile text is escaped and display-spoofing characters
(bidi/zero-width/control) stripped; fields are capped at 256 chars; a "more than shown" note is raised
when the walk stopped early or Peta reports another page. Only Peta's resolved vocabulary
(`approved | rejected | expired`, any case) is hidden — and counted; an unknown or missing status is
shown as-is (fail-visible); items with no reference id are counted, never shown as rows. Every outcome is a labelled state: `ok`, `empty`
("No pending approvals — nothing is waiting on you"), `unavailable` (503, Peta not wired), `failed`
(502 — did not answer / did not answer in time / unexpected shape; upstream text never echoed). The
page holds a `listApprovals`-only reader, so the decide verb is structurally unreachable from it; the
page says in words that approve/reject buttons arrive with M2. The reference-only projection is now a
single shared module used by both this page and the keycard door.
**Key Interfaces:** `src/approvals/projection.ts` (`ApprovalsReader`, `ApprovalReference`,
`ApprovalsListFilter`, `projectApprovalReference`, `approvalsArray`, `hasMoreApprovals`,
`readApprovalReferences` (door), `readPendingApprovals` (inbox), `MAX_APPROVALS`, `MAX_FIELD_CHARS`,
`MAX_PENDING_PAGES`), `src/peta/client.ts` (`listApprovals(filter?)`), `src/http/approvals-inbox.ts` (`renderApprovalsInbox`,
`formatAge`), `src/http/routes/approvals.ts` (`registerApprovalsInbox`, `GET /admin/approvals`),
`src/http/app.ts` (`AppOptions.now`; always mounted, reader-only wiring), `src/http/harness-frame.ts`
(nav link), `src/http/routes/keycard.ts` (door reads through the shared module).
**Related ADRs:** capability-gap ruling TP-2 (APPROVAL_LOG 2026-08-20); build plan
`docs/handoffs/2026-08-20-M1-build-plan.md` §3; D8; ADR-0008 (door contract unchanged).
**Test Coverage:** `approvals-projection.test.ts` (closed allow-list, caps, Peta 1.2.x shape, hasMore,
bounded/labelled read); `approvals-inbox.test.ts` (guard, aggregation across identities, D8 canary,
ages, empty state, hidden-count, more/cap, escaping, 503/502 labels with no upstream echo, no
decide affordance, nav link); `keycard-routes.test.ts` unchanged and green (door regression).
**Known Limitations:** read-only — opening a row to approve/reject waits for the M2 approval surface
(C.3); no auto-refresh (Reload link); Peta's pagination is not walked (first page + "more" note);
"pending" = not in Peta's resolved vocabulary (an unknown or missing status is shown, fail-visible);
the Peta client still has no byte cap / fetch abort (BUGS #35 — the timeout stops waiting, not the
transfer).

---

## Feature 11: The harness under the chat address (one front door, terminal half) + LibreChat theme

**Phase Built:** 2 — M1 (terminal plane), operator correction 2026-08-27
**Status:** Complete
**Summary:** The console is reachable at `https://pantheon.ferrumcorde.com/harness/` — the chat
address — so the operator's development sessions no longer live behind a door labelled "admin".
The VM's Caddy path-splits the chat site (`handle_path /harness/*` → admin service, with
`X-Forwarded-Prefix: /harness`); the service reads that validated prefix per request and builds
every URL it emits through one helper, so the admin address keeps working unchanged (root mount) and
the keycard door keeps its URL. Pages share one stylesheet with LibreChat's own token values and
follow LibreChat's light/dark choice; the harness's Chat tab embeds the chat page when opened from
the chat address (same origin), and links to it from the admin address. LibreChat's footer gains
**Terminals** and **Configuration** links. Registration stays on the Configuration page.
**Key Interfaces:** `src/http/base-path.ts` (`BASE_PATH_HEADER`, `basePathFrom`, `requestBase`,
`withBase`), `src/http/theme.ts` (`THEME_ASSET_PATH`, `HARNESS_THEME_CSS`, `THEME_BOOT_JS`,
`pageHead`, `XTERM_THEME_JS`), every page renderer takes `base` (`HarnessFrameModel`,
`TerminalTabModel`, `ConfigPageModel`, `ApprovalsInboxModel`, keycard pages, login page); client
scripts read `<html data-base>` (and `data-chat-url`); `deploy/Caddyfile` (chat site path split),
`deploy/.env.example` (`CUSTOM_FOOTER`).
**Related ADRs:** ADR-0005 (single entry point, both modalities); step-08 item 5 (one front door —
HOW: frame links into chat, chat links into the frame, one address); ruling 2026-08-27
(APPROVAL_LOG); design `docs/2026-08-27-harness-under-chat-address-design.md`.
**Test Coverage:** `base-path.test.ts` (header validation, `withBase`), `theme.test.ts` (token values,
boot script behaviour in jsdom incl. storage events), `mount-prefix.test.ts` (every page, form,
asset, redirect and login round-trip under the prefix; root mount unchanged; unclean header fails
closed; public stylesheet; static invariant over `src/http`), `harness-shell.test.ts` (socket and
tmux fetch under the base; Chat tab iframe vs link).
**Known Limitations:** the entry point on the chat page is a footer link (LibreChat has no custom
nav hook; an upstream "custom links" proposal may follow); two sign-ins remain (console passphrase
and LibreChat account) until M2; the `/harness` → `/harness/` redirect is Caddy-only (not unit
tested; verified live); `pantheon-admin.*` keeps `X-Frame-Options: DENY` so the Chat tab there is a
link, not an embed.

---

## Feature 12: Machines sidebar (collapsible machines → tmux sessions)

**Phase Built:** 2 — M1 (terminal plane), operator request 2026-08-27; built 2026-08-28
**Status:** Complete
**Summary:** The harness page's launch bar became a collapsible left sidebar: **Chat** at the top (opens
the Chat tab), then one group per registered dev machine, each foldable, showing its state in words
and a glyph. A ready machine's group holds the plain-shell button, its live tmux sessions (click to
attach), Refresh, and the new-session form (create + attach); a not-ready machine's group says why
and links to Configuration, where registering still happens. The sidebar and every group remember
whether you left them open or closed. Terminal tabs and the Chat tab stay in the main area.
**Key Interfaces:** `src/http/harness-frame.ts` (`sidebar()`, `machineGroup()`, client:
`[data-sidebar]`, `[data-sidebar-toggle]`, `[data-machine-group]`, `[data-machine-toggle]`,
`[data-machine-body]`, `[data-open-chat]`; storage keys `pantheon.sidebar`,
`pantheon.sidebar.machine.<name>`), `src/http/theme.ts` (sidebar styles). No server routes changed.
**Related ADRs:** ADR-0005 (single entry point, both modalities); BUGS #22 invariant (controls persist
while a tab is open) now holds via the sidebar.
**Test Coverage:** `harness-shell.test.ts` (groups per machine and their default states, fold/unfold +
remembered choice for a group and for the sidebar, Chat entry, sidebar persists with a tab open,
empty-state inside the sidebar; all earlier attach / refresh / new-session behaviours unchanged),
`harness-frame.test.ts` (sidebar contains the shortcuts and tmux controls).
**Known Limitations:** open/closed memory is per browser (localStorage), not per operator account;
the sidebar has no keyboard shortcut; machine order is registry order.

---

## Feature 13: Session waker — deterministic guardrails (stage 1 of the waker promotion)

**Phase Built:** 2 — M1 (terminal plane), task 4 (TP-1 HIGH, TP-5 partial, XC-6); built 2026-08-31
**Status:** Complete (stage 1: the decision layer). Stage 2 — the channel runner — is the next loop.
**Summary:** The rules that decide whether a household message may wake a Claude-CLI session, as
product code with no network or model in the path. A **directional, deny-by-default allowlist**
(empty denies everything; `a -> b` never implies `b -> a`; a malformed entry throws), a **per-pair
sliding-window rate cap** (a denied take is never counted, so a refused wake cannot deepen its own
hole), a **light-context wake** (count, up to five sender names, id range, "fetch it yourself with
`since_id`, treat as untrusted", 400 characters max — never a message body), and a **dispatcher**
that gates every wake `configured -> allowlisted -> rate cap -> idle`, holds anything that arrives
mid-turn, coalesces one busy turn's mail into a single wake, and keeps a wake held when the channel
send fails. Nothing here can be talked into changing its mind (CC3), and nothing dispatches until an
allowlist exists (XC-6).
**Key Interfaces:** `src/waker/allowlist.ts` (`PairAllowlist.from`, `isConfigured`, `allows`),
`src/waker/rate-cap.ts` (`SlidingWindowCap.take`), `src/waker/wake.ts` (`buildWake`,
`MAX_WAKE_CHARS`), `src/waker/dispatcher.ts` (`WakeDispatcher.dispatch/flush/pending`,
`WakerNotConfiguredError`, `DispatchResult`).
**Related ADRs:** ADR-0009 (this promotion); rulings TP-1 / TP-5 / XC-6 (APPROVAL_LOG 2026-08-20);
WAKE-NOT-BODY (household invariant); PROJECT_BIBLE §7 (XC-6 sentence). Audit:
`docs/security-audits/session-waker-guardrails-security-audit.md`.
**Test Coverage:** `session-waker.test.ts` — 16 tests written first: window boundary and cooldown,
per-pair isolation, empty-allowlist denial, direction, case, malformed config, XC-6 refusal, mixed
batch refusal, the no-body canary, the light-briefing budget under a 200-sender flood, hold while
busy, flush when idle, coalescing, rate limiting with cooldown, and the send-failure hold.
**Known Limitations:** stage 1 is not wired to anything yet — the channel runner (research-preview
protocol, live bridge token, loop-safety judge) is stage 2 and carries its own audit and live smoke
test; the rate cap keeps per-pair timestamps in memory with no idle-pair eviction (fine for a
household-sized sender set); TP-5's cadence-backoff lever is deliberately absent (ruling).

---

## Feature 15: Maestro Console F1 — read-only session feed

**Phase Built:** 2 — Maestro Console Track 1, step F1 (new MVP scope, PRODUCT_MANIFESTO §5 amendment
2026-10-16); built 2026-10-16/17 as one commit (ruling A1)
**Status:** Complete in code. Next: deploy to VM 1093, then a read-only real-use period of at least
3 days (spec §11). The O1 rule for reply-borne questions is fixed from that period's data before F2
is planned.
**Summary:**
- **What it shows:** a **Console** tab in the harness (`/console`) shows every Claude Code session in
  tmux on every registered dev machine without any setup on the machines. The first tab row lists
  the machines, each with its worst state and per-state counts. The second row lists the selected
  machine's projects (one per tmux session, with glyph, name and border from the settings file).
- **Cards:** each Claude reply becomes a card with its masked TL;DR, age and tool-call count.
  **▸ full text · ▸ why · ▸ what it did** are read live from the machine on demand and never stored.
- **Collapsed cards (Karl's ruling A1, 2026-11-18):** only the newest card of each project whose session is
  still running is open. Every other card is one line (mark, project, title, age; two lines under 760 px) that
  opens with a click or its **▸ Open** control; **▾ Collapse** closes it, and **Fold all / Expand all**
  applies to every card shown. Choices last for the page load and nothing is stored. A card is not collapsed
  in the middle of something: an unsent reply in its box, a send or dismiss in flight, an outcome line less
  than a minute old, a commit approval under way, a passphrase dialog opened from it, or the keyboard inside
  it. A card collapsed by hand opens again if it starts to need the operator.
- **Close an ended project's tab (Karl's rulings A2 and A1, 2026-11-19):** a project tab whose sessions have
  all ended has a **✕ Close** control beside it. Closing takes the tab and that project's cards out of the
  console in every browser; nothing is deleted, and the cards stay in the database until the 90-day
  retention. It needs sign-in but not the passphrase, and is refused while any session of the project is
  still running. If a new session later starts in that project, its tab is back and shows that session
  only; a closed session that is itself continued comes back with its cards. There is no reopen control.
- **NEEDS YOU:** a session needs you when its session file says `waiting`, when a permission, trust or
  `AskUserQuestion` menu is on its screen (even while it is `busy`), or when a pending-approval file
  exists. Those cards are pinned on top and the tab title counts them.
- **Read-only:** nothing on the page can act on a session. There is no reply box, no Submit and no
  answer button; menus are answered in the terminal (**Open terminal ↗**).
- **Fail visible:** every state is a glyph plus a word, never colour alone. Every failure is labelled:
  ✕ UNREACHABLE, ⚠ CAN'T READ, … no data yet, ○ ENDED, ? UNKNOWN STATUS ‹value›, "not reachable —
  start it in tmux", and a banner when the settings file is refused.

**Key Interfaces:**
- **Remote commands:** `src/console/probe-command.ts` (`buildProbeCommand`, `buildExpandCommand` — the
  two read-only remote scripts); `src/console/probe.ts` (`runProbe`, `parseProbeOutput`).
- **Parsing and storage:** `src/console/transcript.ts` (`splitTurns`, `extractTldr`);
  `src/console/cards.ts` (`stateFor`, `detectNeedsYou`, `kindFor`, `buildCardFaces`, `projectKeyFor`,
  `pickLiveSession`); `src/console/menu-fixtures.ts` (`menuOnScreen`); `src/console/masking.ts`
  (`maskSecrets`, `MASK_PATTERNS`); `src/console/store.ts` (`SqliteConsoleStore`).
- **Polling and expand:** `src/console/poller.ts` (`createConsolePoller`, `createProbeExec`);
  `src/console/expand.ts` (`expandCard`); `src/console/settings.ts` (`loadConsoleSettings`,
  `consoleSettingsFrom`).
- **Routes and page:** `src/http/routes/console.ts` (`GET /console`, `GET /console/api/state`,
  `GET /console/api/cards/:id/expand`); `src/http/console-page.ts` (`renderConsolePage`,
  `CONSOLE_CLIENT_JS`, `CONSOLE_FONT_ASSETS`).
- **Configuration:** env `PANTHEON_CONSOLE_SETTINGS`. Tables `console_session` and `console_card`
  (Bible §5).

**Related ADRs:** ADR-0010 (and its follow-up 2026-10-17); rulings R1 (store only the masked face) and
R5 (menus read-only); TM-026 (machine probe); Bible §9 C.9. Audit:
`docs/security-audits/maestro-console-f1-security-audit.md`.

**Test Coverage:** 260 tests in 12 files, all passing on 2026-10-17:
- `console-settings` 13, `console-masking` 28 (one per pattern, plus a mutation guard proving every
  pattern bites and linear-time guards on hostile input), `console-probe-command` 11 (allow-lists and
  the read-only invariant), `console-probe-parse` 19.
- `console-transcript` 27 (turn boundaries, partial lines, oversize lines, every-byte two-slice
  sweeps), `console-menu-fixtures` 21 (real captured menus match; a fenced copy, the bare prompt and
  the CDF render do not), `console-cards` 23, `console-store` 20.
- `console-poller` 40 (budget, catch-up, offset reset, session exit, per-machine isolation),
  `console-expand` 17 (span, uuid and count checks; nothing stored), `console-routes` 11 (guard matrix,
  keycard 403, no-store, ids), `console-page` 30 (jsdom: tab rows, states, expand, banners, an
  `innerHTML` spy with hostile payloads).
- Also extended: `harness-frame.test.ts` (the header link), `http-app.test.ts` (font assets) and
  `server.test.ts` (`PANTHEON_CONSOLE_SETTINGS` and its default).

**Known Limitations:**
- **Not in F1:** no Submit, reply-borne questions (O1) and cheat-sheet areas or skills (stored and
  validated only, no screen uses them yet).
- **Undocumented formats:** `sessions/*.json` and the menu screens are undocumented Claude Code
  formats. A change shows as CAN'T READ or a missed menu, not as a wrong state.
- **Menu detection limits:** fence tracking covers only the captured pane tail. The
  `1 to review · 2 to send · 0 to dismiss` prompt was never observed on a real screen.
- **Projects outside tmux:** a session without a tmux pane (or in an `sh-*` session, reserved for F2
  machine shells) is listed under "not reachable".
- **Open terminal ↗** opens the Terminals tab, not the exact session.
- **Settings take effect on restart:** the settings file is read once at startup.
- **Masking misses:** an unrecognised secret format can reach a card face or the live expand view
  (spec §8.4 residual). See the audit for the full residual list.

## Feature 16: Maestro Console F2 — answer from the page

**Phase Built:** 2, Maestro Console Track 1, step F2 (spec §6.4, §6.6, §7, §8, §14); built 2026-10-19/20
as one commit (ruling A1 carried from F1). Task 12, the commit-approval screen, was added on Karl's
ruling "Build it" (2026-10-20) because spec §6.4 already required it.
**Status:** Complete in code. Next: deploy to VM 1093 (settings file v3 with the `machines` key, a
database backup, tmux 3.2 or later and `claude` checked on Linux-Dev), then UAT-6. What a pasted
reply does inside Claude Code's input is judged in UAT-6; unit tests cannot prove it.
**Summary:**
- **Reply from a card:** each card has a reply box with a byte counter (4,096 bytes at most) and
  **Submit**. The text is validated on the server: it is refused, never stripped, when it is empty,
  too long, not valid UTF-8, or carries control characters or ESC.
- **Reply questions (O1):** when a reply's TL;DR says it is waiting on you, the card is raised as a
  question with a **Dismiss** button. Lettered options appear as buttons that only **copy** the id
  into the box (you still press Submit). The rule is Karl's O1 ruling; its measured precision on the
  survey was 23 of 30, so a false ask can be dismissed.
- **Sentinel answers:** a pending-approval sentinel with option ids gets buttons that **send** only
  that id. **Commit approvals never get a button** (D5): you type the id.
- **Step-up:** the first send asks for the operator passphrase and opens a 15-minute window, shown in
  the header with a **Drop elevation** button. The window is server-side and keyed on the cookie
  session. A bearer-only caller cannot open it.
- **Delivery:** one allow-listed script per send re-verifies the target on the machine (session id,
  raw `procStart`, pid, pane process chain, no menu or trust prompt on screen, pane not in copy mode)
  and pastes the text as one bracketed paste. The text travels as base64 and is never in a command
  line.
- **Audit:** every send writes an `attempted` row before any dial and a `result` row after, into
  `console_submit_log` (append-only by two triggers, kept forever, R6). A failed audit write means no
  dial.
- **Outcomes, all labelled:** `sent` ("answered by you", "sent — waiting for the session", or "queued
  — the session is busy"), `refused_target_changed`, `refused_menu_visible` (including copy mode),
  `failed`, and `unconfirmed` ("Could not confirm the send — check the Claude session before sending
  again"). A retry after a lost answer or a server error keeps its key, so it cannot paste twice.
- **Commit-approval screen (Task 12):** after you send the first id of a commit approval, the card
  reads the session's screen (masked, last 60 lines or 8 KiB, never stored) and says "Check the staged
  change above, then type ‹id› again and press Submit to confirm". While the read is out it says
  "… reading the session's screen". After Hide or a failed read it says the screen "is not shown here"
  and points to the Claude session. Bidi controls on the screen show as `⟦U+XXXX⟧`. Each Submit
  starts a fresh send for its card; a read from an earlier send never overwrites a later status.
- **Machine shell drawer:** a drawer pinned to the bottom of the window holds one shell per machine, opened
  with **Ctrl + semicolon** (Ctrl+backtick until BUGS #87, 2026-11-17) or the bar button, resizable. Opening it
  puts the keyboard in the shell; the shortcut does nothing while a dialog is open. **Esc inside the drawer minimises it and is not
  sent to the shell.** Every open is audited write-ahead (`opened_shell`).
- **Claude-session view:** a **Claude session** switch on a project shows its live session in place
  of the cards; menus are answered there.
- **New Session / New Project:** **+ New session** lists the folders under the machine's projects
  root; a click starts Claude there, and **Create project** makes a new folder and session. Both need
  the step-up. The root comes from the settings file's `machines` key.
- **What is never sent or stored:** a reply is never stored in `console_card` or `console_session`;
  only the audit copy (`text_masked`, a stronger mask, at most 8,192 bytes) is kept in the submit log.
  The passphrase is never stored or logged. The session screen and the expand text are never stored.
  Nothing a session wrote is ever sent back into a session; a button sends at most an option id of 8
  characters.

**Key Interfaces:**
- **Remote commands (new mint sites):** `src/console/deliver-command.ts` (`buildDeliverCommand`,
  `parseDeliverOutput`); `src/console/session-command.ts` (`buildListProjectsCommand`,
  `buildCreateSessionCommand`, `parseListProjectsOutput`, `parseCreateSessionOutput`);
  `src/devmachine/tmux.ts` (`buildTmuxAttachCommand` with `create` and `cwd`, `remoteDirProblem`);
  `src/console/probe-command.ts` (`buildPaneTailCommand`).
- **Validation and storage:** `src/console/submit.ts` (`validateSubmitText`, `SubmitOutcome`);
  `src/console/store.ts` (`console_submit_log`,
  `appendSubmitLog`, `findSubmitResult`, `markAnswered`, `markDismissed`); `src/console/masking.ts`
  (`maskSecrets`, `maskSubmitText`).
- **Step-up:** `src/http/auth/step-up.ts` (`requireElevated`, `cookieSessionId`).
- **Routes and page:** `src/http/routes/console.ts` (`GET`/`POST /console/api/step-up`,
  `POST /console/api/cards/:id/submit`, `POST /console/api/cards/:id/dismiss`,
  `GET /console/api/cards/:id/pane`); `src/http/routes/console-sessions.ts`
  (`GET /console/api/machines/:name/projects`, `POST /console/api/machines/:name/sessions`);
  `src/http/routes/terminal.ts` (`?shell=1`); `src/http/console-page.ts`;
  `src/http/terminal-client.ts`; `src/http/harness-frame.ts`.
- **Configuration:** the settings file's `machines` key (`projectsRoot` per machine). Table
  `console_submit_log` and three added `console_card` columns (Bible §5). `.env.local.example`:
  nothing new.

**Related ADRs:** ADR-0010 (and its follow-ups 2026-10-17 and 2026-10-20); rulings R4 (step-up), R5
(menus stay read-only; options are shown and the Claude-session view opens), R6 (append-only audit),
D5 (no commit-approval buttons), D18 (terminal access needs operator sign-in only); TM-020 and TM-025;
Bible §4, §5, §7, §9 C.9. Audit: `docs/security-audits/maestro-console-f2-security-audit.md`.

**Test Coverage:** `Test Files 74 passed | 1 skipped (75)`, `Tests 1375 passed | 5 skipped | 1 todo
(1381)` on the staged tree, measured 2026-10-20 (F1 closed at 961 passed). New test files:
`console-step-up`, `console-submit`, `console-deliver-command`, `console-session-command`. Extended:
`console-store`, `console-routes`, `console-page`, `console-poller`, `console-masking`,
`console-cards`, `console-probe-command`, `console-settings`, `console-menu-fixtures`,
`console-transcript`, `terminal-route`, `devmachine-tmux`, `devmachine-connection`, `http-app`,
`mount-prefix`, `preprocessor-routes` and `server`.

**Known Limitations:**
- **Esc in the drawer is swallowed:** it minimises the drawer and is not forwarded to the shell, so
  programs in the drawer shell (vim, less, fzf) never receive it. Ctrl + semicolon and the bar button
  also toggle the drawer. Karl kept this behaviour (A1, 2026-10-20).
- **Terminal access is not step-up gated (accepted, D18):** anyone holding the operator cookie can
  type into a session through the Claude-session view or the drawer, and can Submit inside Karl's
  open 15-minute window.
- **Commit-approval screen:** it closes at the start of every Submit, including one whose step-up is
  then cancelled (one **Show** restores it); a failing automatic re-read discards a good screen
  (**Refresh** restores it); the screen may predate CDF's render (the second read at about 2 seconds
  and **Refresh** are the remedy).
- **No passphrase throttle (accepted):** a wrong passphrase is logged at warn but not rate-limited.
- **Unprefixed secrets:** a raw 40-character secret with no known prefix, pasted into a reply, is
  kept in the audit copy unless it is a hex run or a long mixed run (spec §8.4 residual).
- **Stale session file with a recycled pid** passes the liveness check until the probe compares
  `procStart` with the live process (BUGS).
- **Reload:** a reload does not restore the selected machine, project, view or drawer; terminals
  re-attach when you reopen them.
- **Input line check (UAT-7, BUGS #98):** a reply is refused when Claude's input line already holds typed
  text, and **Send Enter only** accepts what is there (refused when nothing is typed there; not offered on a
  commit approval). Grey text in
  that line does not count as typed; how a grey suggested reply combines with a pasted one is not
  established. A pane in which no input line is found is treated as empty, so the reply is pasted as
  before.
- **Desktop only:** the Claude-session view and the shell drawer need a window at least 900 px wide.

## Feature 17: Projects in the AI_Users layout — list, create, adopt (identity slice 1)

**Phase Built:** 2, identities for terminal sessions (ADR-0012), slice 1 of eight (design §5, §6.1, §6.2, §7.1,
§7.3, §8, §9, §10); built 2026-12-22 as one commit from the plan
`docs/superpowers/plans/2026-12-22-identity-slice-1-projects.md`. Karl approved the plan as written (X1) and
changed none of its builder calls P1 to P9.
**Status:** Complete in code; not deployed (VM 1093 runs `020f034`). Next: the deploy with the `profiles` key
(Karl confirms each machine's AI_Users root on the change card), the live check on Mac-Mini and Linux-Dev, then
slice 2 and UAT session 8.
**Summary:**
- **A place for projects.** A project is a folder `AI_Users/<user>/Claude/<project>` on a dev machine with
  `Project.md` (its card) and the folders `Identity`, `Project_Files`, `Artifacts`, `Handoff_docs` and `Skills`.
  Where `AI_Users/<user>` sits on each machine is the settings key
  `profiles.<user>.machines.<machine>.aiUsersRoot` (call P1). Exactly one profile is accepted (P2).
- **The list.** **+ New session** shows the folders of that place under "Projects in AI_Users", each row told
  by a symbol and words: `○ start Claude here`, `● running — open it`, `◇ not set up` (with **Adopt**), `⚠ its
  card does not match Pantheon's record`. Everything a machine reports is shown as text and trusted for nothing:
  a project is ready only when its card carries the ID of one of Pantheon's own records for that folder.
- **Create.** A name of letters, digits, `_` and `-` (spaces become `_`). It is refused when it reads like an
  existing project's once capitals, spaces, `_` and `-` are ignored — in the new layout, in Pantheon's records
  and under the old projects root (P3). Pantheon writes its record first (P4), then makes the folder, the card,
  a git repository and one first commit as `Pantheon <pantheon@localhost>` (P5). Creating does not start a
  session (P9).
- **Adopt.** A folder Pantheon did not make is listed as "not set up". After a confirmation in its row, Adopt
  adds the card and the missing folders. It never replaces a `Project.md`, moves or renames nothing, runs no
  git command and refuses a link (P6). Adopting a project Pantheon already knows writes the same card again.
- **`Projects.md`.** A generated list of the user's projects on the machine, written into the AI_Users folder
  after every create and adopt and at each sign-in (P7): ready projects with their last session and a one-line
  purpose, folders not set up yet, and folders not yet moved from the old root. A `Projects.md` that Pantheon
  did not write is left alone.
- **Starting.** A row of the new layout starts Claude in its folder through the existing new-session route.
  The old list and its **Create project** stay under "Folders under the old projects root (until they are
  moved)".
- **Both new actions need the passphrase window** and write an `attempted` audit row before any dial and a
  `result` row after, each with the owner.

**Key Interfaces:**
- **Settings and who-is-who:** `src/console/settings.ts` (`profiles`, `aiUsersRootFor`); `src/console/profile.ts`
  (`machineAccountFor`, the one place that answers which account and which root).
- **Remote commands (a new mint site):** `src/console/project-command.ts` (`buildScanProjectsCommand`,
  `buildCreateProjectCommand`, `buildAdoptProjectCommand`, `buildWriteDirectoryCommand`,
  `parseScanProjectsOutput`, `parseProjectScriptOutput`).
- **Card, directory text, names:** `src/console/project-card.ts` (`renderProjectCard`, `parseProjectCardHead`,
  `cardPurposeLine`, `renderProjectsDirectory`, `projectNameKey`, `assertNewProjectName`).
- **Reconciler and directory file:** `src/console/project-directory.ts` (`readMachineProjects`,
  `createDirectoryRefresher`).
- **Storage:** `src/console/store.ts` (table `console_project`; `insertPendingProject`, `markProjectReady`,
  `deletePendingProject`, `listProjects`, `lastSessionByFolder`; column `console_submit_log.owner`).
- **Routes and page:** `src/http/routes/console-projects.ts` (`GET /console/api/machines/:name/ai-projects`,
  `POST …/ai-projects`, `POST …/ai-projects/adopt`); `src/http/routes/console-sessions.ts` (a folder of the
  layout is admitted); `src/http/auth/operator-auth.ts` (`onSignIn`); `src/http/console-page.ts` (the dialog's
  three sections). Reference: `docs/api and interfaces/console-projects.md`.
- **Configuration:** the settings file's `profiles` key. `.env.local.example`: nothing new.

**Related ADRs:** ADR-0012 and its follow-up of 2026-12-22 (calls P1 to P9 and the build's rulings); rulings G1
(an owner on every record), K1, L2, X1; TM-020, TM-030, TM-034; Bible §4, §5 (`console_project`, DM-7), §9 C.9
and C.10. Audit: `docs/security-audits/identity-slice-1-projects-security-audit.md`.

**Test Coverage:** `Test Files 86 passed | 1 skipped (87)`, `Tests 2169 passed | 5 skipped | 1 todo (2175)` on the
Mac checkout after the second and third reviews' fixes, measured 2026-12-23 (2155 of 2161 before them). The split between
passed and skipped depends on where the suite runs: some tests skip when a tool or a local file is missing. On the
commit before those fixes a fresh clone on the Mac gave 2153 passed and 7 skipped, and CI on Linux 2152 passed and 8
skipped, of the same 2161. New test files: `console-profile`, `console-project-card`,
`console-project-command`, `console-project-command.exec` (the four scripts really run through `/bin/sh` in
temp folders, under a root with a space and shell characters), `console-project-directory`. Extended:
`console-settings`, `console-store`, `console-routes`, `console-page`, `browser-auth`, `http-app`.

**Known Limitations:**
- **Not deployed, and not run against a real machine:** the four commands have run through a local `/bin/sh`
  only. Real SSH, GNU userland on Linux-Dev and the look of the dialog in a browser are checked at the deploy.
- **A record outlives its folder.** A project whose folder was removed or renamed on the machine keeps its
  name. It comes back by making the folder again and adopting it; removing the record is not a page action yet,
  and the name hint cannot see such a record (it can say "free" and the server then refuses).
- **A folder that is not set up cannot be started from the page** until it is adopted; a folder whose card does
  not match can.
- **A repository that ships its own `Project.md` cannot be set up** while that file is there.
- **The purpose line is free text** (160 characters) that any session in the project can write and other
  sessions read in `Projects.md` (TM-030, residual R-B of the audit).
- **A purpose line with an invisible character is not shown at all,** and that includes most coloured emoji: they
  carry a variation selector (U+FE0F), which is refused with the other characters a reader cannot see. The row then
  shows "—" and nothing says why.
- **Identity columns read "none yet" and "none"** for every project until slice 3.
- **Audit rows of Create and Adopt do not name the project** (no Project ID on the row).
- **An empty list is not proof:** a root that is not there, a mistyped root and a disk that is not mounted all
  list as "no projects", and the first Create makes the whole path.
- **One user.** The owner on a record is bookkeeping, not a wall (ruling G1).
- **The old "Create project"** under the old root does not check names of the new layout.
- Other residuals: the audit file, R-C to R-J.
