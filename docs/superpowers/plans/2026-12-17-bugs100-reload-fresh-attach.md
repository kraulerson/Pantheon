# BUGS #100 — a reloaded page gets a fresh tmux attach — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a console page that reloads onto a live tmux terminal gets a new SSH session and a new tmux client, so
tmux sets the browser terminal up from scratch (alternate screen, bracketed paste); the old terminal is ended.

**Architecture:** one decision in the terminal WebSocket route (`src/http/routes/terminal.ts`): a `?session=<id>`
that names a live terminal opened with a remote command, presented without a usable `from`, is answered with a
fresh dial of the same machine and command (through `openShell` for a machine shell, `openTerminalForMachine`
otherwise), then the old terminal is closed with the new end cause `replaced`. No page change.

**Tech Stack:** Node 20, TypeScript 5, Fastify 5 + `@fastify/websocket` (`injectWS` in tests), vitest; check
script: Playwright (headless Chrome) + real xterm + local tmux, as `bugs99-reconnect.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-17-bugs100-reload-fresh-attach-design.md`

All paths below are relative to `services/control-plane/` unless they start with `docs/`, `tests/` or a root file
name (`BUGS.md`, `CHANGELOG.md`, `FEATURES.md`, `PROJECT_BIBLE.md`).

## Global Constraints

- A reconnect with a valid `from` (`/^\d{1,15}$/`) is unchanged (BUGS #99): same id, no dial, exactly the missed output.
- A terminal opened without a remote command (plain login shell) is unchanged on any reattach.
- The origin check (same machine and same command) still refuses a mismatched id before any dial.
- No fallback: a failed refresh dial is reported like any failed open; the old terminal is left to its grace timer.
- No page change (`src/http/terminal-client.ts`, `src/http/console-page.ts` untouched).
- `resume` in the `terminal.attached` log line is one of `none | reattached | expired | refreshed`.
- `TerminalEndCause` gains `replaced`.
- Bug-fix Build Loop: stop at 5 of 6 (`documentation_updated`); no `scripts/test-gate.sh --record-feature`.

## Review Focus

1. Two reloads presenting the same id at once (a duplicated browser tab copies sessionStorage): both get their own
   new terminal, the old one is ended once, nothing throws. → Task 1, test `two reloads with one id`.
2. The browser leaves during the refresh dial: the new terminal is ended (BUGS #49 rule); the old one stays in its
   grace. → Task 1, test `a reload whose browser leaves during the dial`.
3. The machine was disabled between the first open and the reload: labelled refusal, no dial. → Task 1, test
   `a reload onto a machine disabled since`.
4. A malformed `from` on a tmux terminal (`from=x`): treated as a reload (fresh dial), never as a reconnect. → Task
   1, test `a malformed from on a tmux terminal`.
5. A machine-shell reload whose `attempted` audit row cannot be written: refused before any dial, old terminal kept
   (existing `openShell` behaviour; pinned once). → Task 1, test `a shell reload whose audit row cannot be written`.

---

### Task 1: The route answers a reload onto a tmux terminal with a fresh attach

**Files:**
- Modify: `src/devmachine/terminal-gateway.ts:103` (`TerminalEndCause`)
- Modify: `src/http/routes/terminal.ts:250-293` (the reattach branch, `resume`, the old terminal's close)
- Test: `test/terminal-route.test.ts` (new describe block; amend the T11-12 shell reattach test at :547)
- Create: `tests/uat/sessions/2026-11-28-session-7/agent-results/bugs100-reload.mjs`

**Interfaces:**
- Produces: `TerminalEndCause = "client_closed" | "grace_expired" | "session_ended" | "closed" | "replaced"`;
  log line `terminal.attached` with `resume: "refreshed"`; log line `terminal.ended` with `cause: "replaced"` for
  the old terminal.

- [ ] **Step 1: Start the fix loop**

Run (repository root): `scripts/process-checklist.sh --start-feature "bugs100-reload-fresh-attach"`
Expected: the Build Loop shows feature `bugs100-reload-fresh-attach`. A "previous feature was not recorded"
warning is expected and is not a block.

- [ ] **Step 2: Reproduce on HEAD with the check script**

Write `bugs100-reload.mjs` from `bugs99-reconnect.mjs`: mount the real `registerTerminalRoute` (from `dist`) on a
Fastify app listening on 127.0.0.1, with `connect` spawning `tmux -L bugs100 -f <conf> new-session -A -s repro`
through `python3 pty.spawn` (each dial = a new tmux client), a provisioned registry machine `mac-studio`, a
`TerminalRegistry` and a quiet log. The page loads the real `dist/http/terminal-client.js` and xterm, opens
`/terminal/mac-studio?tmux=repro`, keeps the id from `onReady`. The pane's shell (`bugs96-tmux-bash.conf`, macOS
bash 3.2) never asks for bracketed paste itself, so the pane runs `printf '\033[?2004h'` first. Precondition,
asserted before going on: the page has `term.modes.bracketedPasteMode === true` and the alternate buffer (if not, the
check is void and stops with VOID, never PASS). Then the pane prints more than 64 KiB (`seq 1 20000`); the page is
reloaded and opens `?tmux=repro&session=<id>` with no `from`. Checks after the reload, each printed as PASS/FAIL:
`term.buffer.active.type === "alternate"`, `term.modes.bracketedPasteMode === true`, and a two-line paste (`echo pasted-1\necho pasted-2`) reaches the PTY wrapped in `\x1b[200~ … \x1b[201~`.
Run: `npm run build && node ../../tests/uat/sessions/2026-11-28-session-7/agent-results/bugs100-reload.mjs "$PWD" /Users/karl/.npm/_npx/e41f203b7505f1fb/node_modules/playwright-core ../../tests/uat/sessions/2026-11-28-session-7/agent-results/bugs96-tmux-bash.conf`
Expected on HEAD: FAIL on all three (normal buffer, bracketed paste off, paste unbracketed), as BUGS row 100 records.

- [ ] **Step 3: Write the failing route tests**

New block `describe("terminal WebSocket route — a reloaded page gets a fresh tmux attach (BUGS #100)")`, using
`frameQueue`, `waitFor`, a `log` that records `info` lines, and sessions whose `close()` fires their `onClose`
callbacks (as `closingSession` in the BUGS #99 block does; `fakeSession`'s `close()` does nothing, so a terminal
built on it never reports closed and never leaves the registry). Lift `closingSession` and the BUGS #49 block's
`slowDial` to file level rather than copying them:
- `a reload (?session=<id>, no from) onto a live tmux terminal dials afresh with the same command, answers with a new id and ends the old terminal`:
  open `?tmux=pantheon` → `id1`; `terminate()`; wait for `terminal.detached`; open `?tmux=pantheon&session=${id1}` →
  `ready.id !== id1`; `connect` called 2 times with `calls[1][2] === calls[0][2]`; `terminals.get(id1)` is
  `undefined`; `resume` values `["none", "refreshed"]`; one `terminal.ended` with `terminal: id1.slice(0, 8)` and
  `cause: "replaced"`.
- `a reconnect with from onto a tmux terminal still reattaches: same id, no dial, the missed output`: as
  `droppedAfterAbc` but with `?tmux=pantheon`; `?tmux=pantheon&session=${id}&from=3` → `{t:"ready", id, pos: 3, hb: 15000}`
  then `{t:"o", d:"def", missed:true}`; `connect` called once.
- `a reload whose dial fails sends the error frame and leaves the old terminal live`: second `connect` rejects
  with `new SshConnectionError("unreachable")` (match the constructor in `src/devmachine/connection.ts`); frame
  `t === "e"`; `terminals.get(id1)?.isClosed === false`.
- `a reload with an id from another tmux target is refused before any dial`: `id1` from `?tmux=pantheon`, presented
  with `?tmux=other&session=${id1}` → `t === "e"`, `m` matches `/does not belong/i`; `connect` called once.
- `two reloads with one id`: two sockets opened together on `?tmux=pantheon&session=${id1}` → two distinct ready
  ids, neither `id1`; `connect` 3 times; exactly one `terminal.ended` with `cause: "replaced"`.
- `a reload whose browser leaves during the dial`: the `slowDial` pattern of the BUGS #49 block; the reload socket
  closes before the dial resolves → the new terminal is closed, `terminals.get(id1)?.isClosed === false`.
- `a reload onto a machine disabled since`: `registry.updateDevMachine(machine.id, { enabled: false })` after the
  first open; the reload → `t === "e"`, `m` matches `/disabled/`; `connect` called once.
- `a malformed from on a tmux terminal is a reload`: `?tmux=pantheon&session=${id1}&from=x` → new id, `connect` 2 times.

Amend the machine-shell test at :547 (ruling T11-12 still holds for a reconnect): rename it to
`?session=<id>&shell=1&from=0 reattaches the shell (no dial, no row); without from it is a reload: a fresh dial and its row pair; the id without shell=1 is refused`,
asserting: with `&from=0` → same id, `connect` 1, `append` 2; without `from` → new id, `connect` 2, `append` 4
(`attempted`, `result`, `attempted`, `result`); the new id presented without `shell=1` → `does not belong`.
Add `a shell reload whose audit row cannot be written`: `appendSubmitLog` throws on its third call → labelled
frame, `connect` called once, the first shell terminal not closed.

- [ ] **Step 4: Run them and see them fail**

Run: `npx vitest run test/terminal-route.test.ts`
Expected: every new test FAILS (same id returned, one dial; `resume` reads `reattached`) except the two guards,
`a reconnect with from…` and `a reload with an id from another tmux target…`, which pass before and after; the
amended shell test fails on its reload half; every older test passes.
Then: `scripts/process-checklist.sh --complete-step build_loop:tests_written` and
`scripts/process-checklist.sh --complete-step build_loop:tests_verified_failing` (repository root).

- [ ] **Step 5: Implement**

In `terminal-gateway.ts` add `"replaced"` to `TerminalEndCause`. In the route: parse `from` once, before the
reattach branch (`/^\d{1,15}$/`, else `undefined`); when `existing` is live, passes the origin check,
`target.command !== undefined` and `from === undefined`, open a new terminal exactly as a new open does (the
`openShell` branch for `target.shell`, else `openTerminalForMachine`) and keep `existing` as the one to replace;
after the BUGS #49 abandoned-dial check, `replaced.close("replaced")`; `resume` is `"refreshed"` for this case;
`from` handed to `startPosition` and `attachSocket` only when `term === existing`. Update the route's header comment
(`?session=<id>` paragraph) to say a reload onto a tmux terminal is a fresh attach.

- [ ] **Step 6: Run the tests, the suite, the linters and the check script**

Run: `npx vitest run test/terminal-route.test.ts` → all pass. `npm test` → the tally line, 0 failed.
`npm run lint` and `npm run build` → exit 0. The Step 2 command → PASS on all three checks.
Then `/mutation-check`: with the refresh branch removed the first new test must fail; with `from === undefined`
dropped from its condition the `a reconnect with from…` guard must fail.
Mark: `scripts/process-checklist.sh --complete-step build_loop:implemented`.

### Task 2: Security audit, documents, commit, deploy

**Files:**
- Create: `docs/security-audits/bugs100-reload-fresh-attach-security-audit.md`
- Modify: `BUGS.md` (row 100), `CHANGELOG.md` (`[Unreleased]` → `### Fixed`), `FEATURES.md` (Feature 3, the
  paragraph at :58-80), `PROJECT_BIBLE.md` (§9 C.6 "a dropped socket keeps the SSH session alive … so a reloading
  console page can reattach"; §9 C.9 two missing lines from the 2026-12-17 health check: the ✕ Close control for an
  ended project, `5d2f103`, and **Send Enter only** with its refusal onto typed text, `015daf7`; both markers'
  `Last Updated` to 2026-12-17)
- Include in the commit: `.claude/approvals.jsonl`, the spec and this plan

- [ ] **Step 1: Security audit**

One fresh reviewer (top tier, max effort, not a fork) reads the diff, the spec and TM-020/TM-011 rows of the Bible's
threat model, and answers: can a reload id open a session on another machine or command; can a reload be used as an
SSH-dial amplifier (each reload is one dial — compare with a fresh open, which costs the same); is a disabled
machine still refused; does any log line carry the whole id. Run `semgrep scan --config auto src/http/routes/terminal.ts src/devmachine/terminal-gateway.ts`
and `gitleaks dir src`; quote the result lines. Write the audit file in the form of
`uat7-remediation-security-audit.md` (verdict, threat review, residuals). Fix reachable findings test-first.
Mark: `scripts/process-checklist.sh --complete-step build_loop:security_audit`.

- [ ] **Step 2: Documents**

BUGS row 100: what was fixed and how it was checked (route tests, the check script before/after), status `Fixed`
(the commit hash goes in with the follow-up `docs(bugs)` commit, as for #89 to #99). CHANGELOG `### Fixed`: one
entry. FEATURES and Bible as listed above. Then Karl runs `scripts/test-gate.sh --reset-health-check` (a hook
reserves resets for him), and `scripts/process-checklist.sh --complete-step build_loop:documentation_updated`. Leave `feature_recorded` unmarked.

- [ ] **Step 3: Self-review, then commit with Karl's approval**

`/self-review-diff`; `git status --short`; stage each file by name; record the commit question (commit-approval
skill, schema-2 sentinel); after Karl's answer, a lone `git commit -m "fix(terminal): a reloaded page gets a fresh tmux attach (BUGS #100)"` with the session's attribution lines.
Karl pushes `main` (Claude cannot); watch `gh run list --branch main --limit 1` until `success`.

- [ ] **Step 4: Deploy to VM 1093 (change card first)**

`deploy/README.md` § "Source of truth: GitHub": on the VM, `git -C /opt/pantheon/pantheon-harness pull --ff-only`;
`npm ci` only if the lockfile changed (it should not); `npm run build` in `services/control-plane`; restart
`pantheon-admin@pantheon` (its live unit works through its drop-in: never install
`deploy/systemd/pantheon-admin.service` over it). A restart signs Karl out and cuts every terminal
(close code 1006): if the E1 drop test is running, record the restart time so it is left out of the comparison.
Verify: `curl -sI https://pantheon.ferrumcorde.com/harness/assets/harness.css | grep -i x-pantheon-build` shows the
new build; a live reload of a console Claude-session view with a long history, then a two-line paste, arrives as one
submission (Karl's check).
