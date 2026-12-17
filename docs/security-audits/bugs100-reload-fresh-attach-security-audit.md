# Security Audit: BUGS #100 — a reloaded page gets a fresh tmux attach

Finding: the UAT-7 remediation review (2026-12-07, R1-1) found that a console page reloading onto a terminal with more
than 64 KiB of history was left out of tmux's alternate screen with bracketed paste off, so a two-line paste reached
a Claude session as two submissions. Karl made it Fix Now (W1, 2026-12-08) and chose the approach (R1, 2026-12-17):
design `docs/superpowers/specs/2026-12-17-bugs100-reload-fresh-attach-design.md`, plan
`docs/superpowers/plans/2026-12-17-bugs100-reload-fresh-attach.md`.

Base commit `2d0b15d`. Changed: `services/control-plane/src/http/routes/terminal.ts` (the reattach branch),
`services/control-plane/src/devmachine/terminal-gateway.ts` (end cause `replaced`, comments),
`services/control-plane/test/terminal-route.test.ts`; new check script
`tests/uat/sessions/2026-11-28-session-7/agent-results/bugs100-reload.mjs`.

## Headline

**Verdict: SHIP.** One review by a fresh top-tier reviewer (Fable, max effort, read-only; in-memory probes against
the compiled route through `injectWS`, one with the real `ssh2` Channel class) returned no Critical and no Important
finding and nine Minor items. The test and comment items were fixed (below); the rest are residuals. The change adds
no route, no stored data, no credential path and no new input path to a PTY: a reload that used to reattach without a
dial now makes the same dial a new open makes, through the unchanged `resolveConnectableMachine` and `openShell`.

## Fixes

| Review item | What was wrong | Fix | Evidence |
|---|---|---|---|
| Minor 1 | The shell tests used a session whose `close()` does nothing, so "keeps the first shell terminal" (refused reload) and "the old shell terminal is ended" (successful reload) could not fail; the row count after the refused request was no longer asserted. | Both shell tests now dial `endableSession` (lifted to file level) and assert `closed`; the row count (4) is asserted again. | Mutation "end the old terminal before the dial": `AssertionError: expected [ true ] to deeply equal [ false ]`; restored. |
| Minor 2 | The spec's call for a duplicated tab whose original is still attached ("that tab shows it ended") was unpinned. | New test `a reload while the original tab is still attached … tells the original its terminal ended`. | Mutation "never end the old terminal": `AssertionError: expected null to deeply equal { t: 'x' }`; restored. |
| Minor 3 | The concurrency test did not pin that both requests took the refresh path. | It asserts `resume` `["none", "refreshed", "refreshed"]`. | Route tests `Tests 56 passed (56)`. |
| Minor 6 | Two gateway comments still said a reloading console page reattaches, and the end-cause list lacked `replaced`. | Comments corrected. | `npm run build` exit 0. |
| Minor 9 (first half) | The check script printed the tmux client count without checking it. | A fourth check: one client attached at the end. | `PASS  one tmux client attached at the end (the old one detached)  (clients: 1)`. |

## Threat review

| Question | Answer | Evidence |
|---|---|---|
| Can a reload id open a session on another machine or with another command? | No. The origin check runs on the live terminal before the refresh decision and before any dial; the dial uses the request's own machine and command, the two values the check matched. | Route `if (origin && …)` before `const replaced`; tests `a reload with an id from another tmux target is refused before any dial`, the shell id without `shell=1`, the other-machine test. |
| Is a reload an SSH-dial amplifier? | No more than a new open: one request is at most one dial, with no retry. The page never repeats a dial without `from`. | Reviewer probes `dials: 2` after one reload, `dials: 3` after two; `terminal-client.ts` `dialUrl` uses the stored id only while `lastId === null`. |
| Is a machine disabled or unprovisioned since the first open refused? | Yes, before any dial and before any audit row. | Test `a reload onto a machine disabled since the first open …`; reviewer probe `{"t":"e","m":"dev machine 'mac-studio' is disabled"} | dials: 1`. |
| Do the service's log lines carry the whole id, user@host, a key path or SSH error text? | No. Only the first 8 characters of an id; a failed dial logs a fixed reason and the error's class. | Reviewer probes `contains old id: false | contains new id: false`; failed-dial line `{"event":"terminal.open_failed",…,"reason":"connect_failed","errName":"SshConnectionError",…}`. |
| Races (concurrent reloads, a still-attached original, an asynchronous ssh2 close)? | No defect. Two reloads each get a terminal and the old one ends once; the original is told `{t:"x"}`; the asynchronous-close window is benign (residual R100-1). | Tests `two reloads with one id …`, `a reload while the original tab is still attached …`; reviewer probes quoted under R100-1. |
| Is the machine-shell audit complete? | Yes. A shell reload is a new dial and writes `attempted` then `result opened_shell`; a row that cannot be written refuses before the dial and leaves the old terminal alone. | Amended shell test (rows `attempted, result, attempted, result`); `a machine-shell reload whose attempted audit row cannot be written …`. |

Threat rows: TM-011 unchanged (no route, guard or stored data added). TM-020 unchanged in kind (same custody path,
allow-listed command builders, nothing typed into a PTY by the refresh); a reload is one more handshake over the BUGS
#17 transport. TM-025 unchanged; the fix removes a cause of unintended submissions.

## Verification

- Route tests: before the fix `Tests 8 failed | 47 passed (55)`, each failure on the assertion that names the
  behaviour; after the fix and the review fixes `Tests 56 passed (56)`.
- Full suite after the review fixes: `Tests 1693 passed | 5 skipped | 1 todo (1699)`, exit 0; `eslint .` exit 0;
  `tsc -p tsconfig.json` exit 0.
- Mutation checks: dropping `from === undefined` fails `a reconnect with from onto a tmux terminal still reattaches`;
  the two mutations under Fixes above. Each restored and the file compared with its snapshot.
- `bugs100-reload.mjs` (the real route, a real xterm in headless Chrome, a local tmux through `pty.spawn`, more than
  64 KiB, a reload): on `2d0b15d` FAIL on all three checks (normal buffer, bracketed paste off, paste
  `echo pasted-1\recho pasted-2`); with the fix PASS on all four (alternate screen, bracketed paste on, paste inside
  `ESC[200~ … ESC[201~`, one tmux client at the end).
- `semgrep scan --config auto` on the two changed source files: `Ran 210 rules on 2 files: 0 findings.`
  `gitleaks dir src`: `no leaks found`.
- Not run: a reload against real ssh2, sshd and tmux on a dev machine; VM 1093 (build `0919d0d` until the deploy).

## Residuals (recorded, not fixed)

| Id | Residual | Why it is left |
|---|---|---|
| R100-1 | ssh2 closes a session asynchronously; until its close event the old terminal is still registered and not closed. A second reload with the same id in that window refreshes again (one extra dial, `close()` called twice, one `terminal.ended`); a reconnect with `from` on the old id is handed the dying terminal and shows "disconnected"; keystrokes from a still-attached replaced tab go to the ended channel, which swallows them (`write() after end() returned: false`, no exception). | Benign: reachable only by the original of a duplicated tab whose connection was down at that moment. Hardening (a terminal marked as ending is not `live` and ignores input) is a follow-up if it is ever seen. |
| R100-2 | The old terminal is closed on the new terminal's success path, before the ready frame; if `close()` ever threw, the page would be told "terminal open failed" although the new terminal is up, and the new terminal would wait out its 2-minute grace. | `stream.end(); client.end()` does not throw in ssh2; no case is known. |
| R100-3 | `terminal.attached resume=refreshed` does not name the terminal it replaced, and `terminal.ended cause=replaced` has no correlation id, so two refreshes at once pair by time only; `refreshed` is also logged when the old terminal had ended by itself during the dial. | Trace polish; a `replaces` field can be added when the E1 log analysis needs it. |
| R100-4 (pre-existing, R1-6) | Caddy's access log on both sites writes the request URI, which holds the whole `?session=<id>` of every reconnect and reload. | Unchanged by this fix; the id works only behind the operator cookie. A `filter` encoder with a `query` filter on `request>uri` would remove it. |
| R100-5 (pre-existing) | A machine disabled or unprovisioned since the first open: the reload is refused, but the old terminal lives on and the same id with `&from=0` reattaches it with no machine check. | Disabling a machine has never ended its live terminals; this change does not widen it. A product decision. |
| R100-6 (pre-existing, BUGS #17) | A reload is one more SSH handshake with no host-key check where a reattach made none. | Same exposure as any open; tracked as BUGS #17. |
| R100-7 | While it runs, the check script serves an unauthenticated terminal route on `127.0.0.1:<random port>` with no Origin check, as `bugs99-reconnect.mjs` does. | A manual check run on the developer's own Mac for a few seconds; not part of the service. |
