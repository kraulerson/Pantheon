# Security Audit: UAT-7 remediation (BUGS #89, #92 to #99)

Finding: UAT-7 (2026-11-28 → 2026-12-07, an automated suite, an adversarial probe and an agent-driven run in Chrome
against VM 1093 build `4b2b114`) and Karl's own reports during it produced BUGS rows #93 to #99; #89 and #92 were
carried into its remediation step. Karl's triage made all of them Fix Now (F2, G1, I1, J2; then N3, P1, Q4 and S1 on
2026-12-07, recorded in rows 98 and 99).

Base commit `5d1a0e8`. Review files (exit criteria, the reviewer's scripts and raw outputs, the triage table) were kept
in the session scratchpad, outside the repository.

## Headline

**Verdict: SHIP after one fix round.** One adversarial review (a fresh top-tier reviewer at max effort, 81 mutations
in a private copy, experiments with a real xterm in headless Chrome against a local tmux, and the new shell function
under macOS `sh`, `dash` and busybox) returned `major_concerns`: two major reachable findings, one major hand-crafted
one, eight minor and three nits. Every reachable finding was fixed and re-verified with the reviewer's own experiment
where one existed; the rest are residuals below. The change adds one new way to act on a session (the Enter key alone)
and two new request parameters (`from` on the terminal address, `enter` on Submit); it adds no route, no stored data
and no new credential path.

## Fixes

| BUGS | Change | Security relevance |
|---|---|---|
| #96 | The scrollback sent to every terminal client after the first is marked `replay: true`; output a reconnecting page missed is marked `missed: true`; the page draws both and sends nothing to the PTY while it does. | Closes a path by which bytes nobody typed reached a shell with the operator's rights: a fresh browser terminal answered tmux's attach-time queries a second time and tmux passed the answers to the shell as keys. |
| #99 | Terminal life-cycle log lines; `log` on the `:8443` Caddy site; automatic reconnect with resume by output position (`?session=<id>&from=<n>`, `pos` in the ready frame); a heartbeat (`{t:"h"}` every 15 s, probe `{t:"p"}`, `hb` in the ready frame); the harness tab closes through the terminal handle; the standalone terminal page uses the shared bootstrap. | `from` selects a suffix of a scrollback the same operator session could already read; it is honoured for a reattach only, parsed as 1 to 15 digits and re-checked against the terminal's own counters. The reconnect uses the same cookie session and the same cross-site refusal as the first dial; a plain GET of the terminal address (the signed-out check) dials nothing. Log lines carry the machine name, an 8-character tag of the reconnect id, a close code and a cause word: no client-supplied string. |
| #98 | The delivery script reads Claude's input line before a paste and refuses when it holds typed text; a new Enter-only send (`{ enter: true }`) presses Enter after the same checks and is refused when nothing is typed there; a **Send Enter only** button, not offered on a commit approval. | Stops a reply being joined to text already in the session's input line. Enter only is the first console action that submits text the console did not carry: it has the same step-up, the same target re-verification and menu refusal, its own audit row (`[Enter only]`), and it cannot run where a menu anchor, copy mode or an empty input line is found. |
| #93, #94, #95 | Console page fixes (collapsed card head, a focus key on the screen text, the machine selection). | #93 restores a state that was told by colour alone when the head was cut. No data path changes. |
| #89 | `deploy/systemd/pantheon-admin.service` is ordered after `docker.service`. | None: ordering only. |
| #92 | Floors for `ws`, `cross-spawn` and `minimatch` in both services' dependency floors test. | Keeps a lockfile from falling back into three advisory ranges unnoticed. |
| #97 | `scripts/session-mcp-gate.sh` added (the script the hook configuration already named). | Restores a development-time check; it is not part of the running service. |

## Threat review

| Question | Answer | Evidence |
|---|---|---|
| Can bytes nobody typed still reach a PTY from the terminal page? | Not from a replay or from missed output. A query in LIVE output is answered, as any terminal does and as tmux needs at attach. | Real xterm against a local tmux: before, `$ 1;2c0;276;0c` at the prompt after one reload; after, no unsolicited input frame on two reloads, on a same-terminal resume, or when the link died before the first output and was resumed 7 s later (review R1-2, the reviewer's `late` experiment: `input frames the page sent (nobody typed): []`). |
| Can the resume position desync the terminal or read more than the scrollback? | No. | The reviewer's randomised run: `rounds 300, resumes 11977, replays 71, failures 0`, with multi-byte output, caps of 16 to 215 and random drops. An impossible `from` is a plain replay. |
| Does a replay leave the page in a state tmux does not expect? | Not on a reconnect (review R1-1, fixed): the terminal is no longer reset before a replay and the remote is made to repaint. | The reviewer's `replay` experiment with a real window-size change: modes before and after `{"buffer":"alternate","bracketedPaste":true,…}`, the page's last lines equal tmux's, and a two-line paste goes out inside paste brackets. A page RELOAD is a different case and is not fixed: BUGS #100. |
| Can Enter only press Enter where a paste plus Enter could not? | No, with one hand-crafted exception that already existed for a paste plus Enter (a list the menu anchors do not know whose cursor row starts with Claude's input mark: residual R1-10). | In the suite, the minted command run under `/bin/sh` with a stand-in tmux: one `send-keys Enter` and nothing else when the line holds typed text; refused, with no write to tmux, on an empty line. By the reviewer, the same command under macOS `sh`, `dash` and busybox: also refused in copy mode and on a permission menu. |
| Can the new shell function be injected or misread into a wrong send? | Pane text only ever reaches `printf '%s\n' "$tail_e"` and `sed`/`grep`/`tr` as data. A misread fails in a known direction: a false "holds text" refuses a paste; a false "empty" pastes as before this change. | 22 rows through macOS `sh` (BSD sed), `debian:12` and `ubuntu:24.04` (dash, GNU sed) and `alpine:3.20` (busybox), identical output; a row holding `/usr/bin & \1 [x]*` came back verbatim. Mutations of the check's sense and of the no-break-space removal are now killed by executed tests. |
| What do the new log lines and the access log record? | The service's lines: nothing client-supplied, and 8 characters of the reconnect id. Caddy's access log on both sites records the request address, which holds the whole reconnect id on a reattach, and logs Cookie and Authorization as `REDACTED`. The id opens nothing without an operator session and dies with its terminal. | Review failed-refutation 15 and finding R1-6 (a throwaway Caddy 2.11.4 with `log`). |
| Does the heartbeat or the probe open a new input path? | No. `{t:"p"}` is answered with `{t:"h"}` only to the attached client and never reaches the PTY; a replaced client gets no answer. | `terminal-gateway.test.ts` (probe is neither input nor a close; a replaced client gets none). |

## Verification

- Suites, lint and build after the fix round: control-plane `Tests 1681 passed | 7 skipped | 1 todo (1689)`, exit 0;
  obsidian-mcp `Tests 55 passed (55)`, exit 0; `eslint .` exit 0; `tsc` exit 0; `caddy validate` on the changed
  Caddyfile (Caddy 2, the image the VM runs) exit 0.
- Real browser against a local tmux (`tests/uat/sessions/2026-11-28-session-7/agent-results/bugs96-repro.mjs`,
  `bugs99-reconnect.mjs`): the #96 reproduction before and after; a dropped connection, a terminal that was gone, a
  silently dead connection noticed 6.0 s after a keystroke and 45.5 s after it went silent.
- The real delivery script against a throwaway Claude Code 2.1.339 session (tmux on a private socket through a PATH
  shim): Enter only with nothing typed refused; `A1` onto an empty line sent; `B1` onto typed `B1` refused, the line
  still `B1`; Enter only then sent; the session received `A1` and `B1`.
- BUGS #93 measured in headless Chrome at fifteen widths (390 to 1728 px) and with the widest label: no sideways
  overflow, every mark and age whole.
- Not run: a real SSH session, the two proxies, VM 1093 (build `4b2b114` until the deploy).

## Residuals (recorded, not fixed)

| Id | Residual | Why it is left |
|---|---|---|
| BUGS #100 | A page reload onto a terminal with more than 64 KiB of history leaves the fresh page without tmux's setup (normal buffer, no bracketed paste). | Present on `HEAD` before this change; needs its own design (attach afresh on reload, or keep the setup sequences). Logged for Karl's triage. |
| R1-9 | The input-line reader knows the colour forms Claude Code 2.1.339 draws; `ESC[2;3m`, `ESC[0;2m` or a hint coloured without the dim code would read as typed text. | Hand-crafted today, and it fails closed (a paste onto an empty line is refused). A Claude Code release that changes its drawing would show as refusals on every send. |
| R1-10 | Enter only presses Enter on a list the menu anchors do not know when its cursor row starts with the input mark. | The same exposure a paste plus Enter always had. |
| R1-11 | An error frame ends the reconnect loop, including a failed SSH dial at the moment of a redial after the 2-minute grace or a service restart. | Refusals must stay final; telling a failed connect apart needs a new frame. The tab says why it stopped. |
| R1-6 | Caddy's access log holds the whole reconnect id on a reattach. | Hygiene only; the changelog sentence was corrected. A query filter in both `log` blocks would remove it. |
| R1-12 | Not pinned by a test: the removal of the window and document listeners on close, the hidden-tab check, the socket-open check before a probe, and the step-up and disabled-box conditions of **Send Enter only**. | Each is guarded by a second condition that is tested (`ended`, the box's own state). |
| R1-14 | The heartbeat goes on to a replaced or ended client until its socket closes; the backoff restarts at 1 s after every ready frame; the Caddy container has no log rotation and the new access log adds a line per console poll; `scripts/session-mcp-gate.sh` exits without blocking on an unparsable state file; an audit row for a typed reply that is literally `[Enter only]` cannot be told from an Enter-only row. | Hypothetical, or inherited from the framework copy. |
| S1 | How a grey suggested reply in Claude's input line combines with a pasted reply is not established. | One suggestion was seen in a throwaway session; typing over it replaced it. A paste over one was not observed. Claude Code's documentation says an unaccepted suggestion is not sent by Enter. |
