# Changelog

All notable changes to this project will be documented in this file.

Format based on [Keep a Changelog](https://keepachangelog.com/) with extended categories
for handoff clarity. Categories are ordered by impact severity.

<!--
  Category definitions:
  - Security: Vulnerability fixes, dependency patches for CVEs, auth changes
  - Data Model: Schema migrations, data format changes, rollback notes
  - Added: New features, new endpoints, new commands
  - Changed: Modifications to existing behavior
  - Fixed: Bug fixes (reference BUGS.md entry if applicable)
  - Removed: Removed features, deprecated endpoints
  - Infrastructure: CI/CD changes, dependency updates, configuration changes, tooling
  - Documentation: Significant doc updates (new ADRs, updated threat model, revised user guide)
-->

## [Unreleased]

<!-- Identity slice 1 — projects in the AI_Users layout (Feature 17; Karl's ruling X1, 2026-12-22; builder calls P1 to P9) -->

### Security
- 2026-12-22 **Four new remote commands, all allow-listed (TM-020, TM-034).** The scan of `<aiUsersRoot>/Claude`, the
  creation of a project, the adoption of a folder and the write of `Projects.md` are each minted by one builder in
  `src/console/project-command.ts` behind `mintScript`: every value passes its allow-list before any command text
  exists and is then single-quoted, and the card and the directory text travel only as canonical base64. Everything a
  machine reports is `trusted:false`: a folder is listed only when its path is exactly `<base>/<its name>` and the
  console mask leaves it unchanged, and a project is ready only when its card's Project ID is the ID of one of
  Pantheon's own records for that folder. Create and Adopt sit behind the passphrase window and write an `attempted`
  row before any dial and a `result` row after, each with the owner. A link is never followed, and a `Projects.md`
  that Pantheon did not write is never replaced.
- 2026-12-22 **One review, eleven findings fixed before the commit.** A fresh top-tier reviewer found no way to make a
  script run a wrong command or leave the configured root, and five Important and nine Minor defects elsewhere. Fixed
  test-first: a project whose card went missing can be adopted again for the same record; the quoting test can now
  fail (every script is also run under a root with a space and shell characters); `Projects.md` takes a ready
  project's row from Pantheon's record, not from a card a session can rewrite; a hand-written `Projects.md` is left
  alone; a creation that stops at `git init` leaves a folder Adopt can finish. Audit and residuals:
  `docs/security-audits/identity-slice-1-projects-security-audit.md`.
- 2026-12-22 **Second review, on pull request #2 (verdict: major concerns; fixed before the merge).** A folder of the
  old projects root is written into `Projects.md` only when every part of its path below the root is a listable
  name; the others are counted in one line and no word of their path is written (the old list goes two levels deep
  and held a parent folder to no name rule). The purpose line also refuses variation selectors, the combining
  grapheme joiner, the Hangul fillers and the braille blank. A link named `Projects.md` that points to a folder is
  reported as a foreign file, like any other link of that name. Two tests pin that the card-restore branch of Adopt
  is limited to this owner and this machine.
- 2026-12-22 **Dependency audit green again (BUGS #101).** `npm audit fix` in `services/control-plane`, lockfile
  only: `parse5` 8.0.1 → 8.1.1 (high, GHSA-wp8c-jm64-5g84; test environment only), `semver` 7.8.4 → 7.8.6
  (moderate, GHSA-rfgr-cjwv-66j6), `hono` 4.13.19 → 4.13.28 (low, GHSA-fchq-xxfc-3c5m), and `entities` 8.0.0 →
  9.0.0 under `parse5`. The ranges are pinned in `test/dependency-floors.test.ts`. The red audit step had also kept
  CI's seven later steps from running.

### Data Model
- 2026-12-22 **New table `console_project`; new nullable column `console_submit_log.owner`.** Both additive (ruling A):
  `CREATE TABLE IF NOT EXISTS` and an `ALTER TABLE … ADD COLUMN` guarded by `PRAGMA table_info`, so an existing
  database gains them at the next start and keeps its rows. `console_project` holds Pantheon's record of each project
  (owner, machine, AI system, name, comparison key, path, origin `created` or `adopted`, state `pending` or `ready`),
  unique on `(owner, machine, ai_system, name_key)` and on `(machine, path)`. The audit table takes four more
  outcomes: `project_created`, `project_created_uncommitted`, `project_adopted`, `refused_name_taken`. **Rollback:**
  an older build does not read the table or the column (its queries name their columns); nothing has to be removed.

### Added
- 2026-12-22 **Projects in the new layout: list, create, adopt (Feature 17).** With a `profiles` key in the console
  settings file (`profiles.<user>.machines.<machine>.aiUsersRoot`), **+ New session** shows the projects in
  `<aiUsersRoot>/Claude` on that machine. **Create project** makes the folder with `Project.md`, the folders
  `Identity`, `Project_Files`, `Artifacts`, `Handoff_docs` and `Skills`, a git repository and one first commit by
  `Pantheon <pantheon@localhost>`; the name uses letters, digits, `_` and `-` and is refused when it reads like an
  existing project's (ignoring capitals, spaces, `_` and `-`) in the new layout, in Pantheon's records or under the
  old root. A folder Pantheon did not make is listed as "not set up" and **Adopt**, after a confirmation, adds the
  card and the missing folders without moving, renaming or committing anything. Creating does not start a session;
  a project is started from its row.
- 2026-12-22 **`Projects.md`, a generated directory of the user's projects on a machine,** written into the
  `AI_Users` root after every create and adopt and at each sign-in: ready projects with their last session and a
  one-line purpose, folders not set up yet, and folders not yet moved from the old root.
- 2026-12-22 Routes `GET /console/api/machines/:name/ai-projects`, `POST /console/api/machines/:name/ai-projects` and
  `POST /console/api/machines/:name/ai-projects/adopt` (`docs/api and interfaces/console-projects.md`).

### Changed
- 2026-12-22 **The New session dialog has three sections,** "Projects in AI_Users", "New project" and "Folders under
  the old projects root (until they are moved)". The old list and its **Create project** work as before. The
  keyboard no longer starts in the old form: it starts on the dialog and goes to the new project's name field once
  that list is in (to the old form's field on a machine without an AI_Users root).
- 2026-12-22 `POST /console/api/machines/:name/sessions` also admits a folder that is exactly
  `<aiUsersRoot>/Claude/<name>`. A sign-in now also renews the directory files in the background.

### Documentation
- 2026-12-22 FEATURES.md (Feature 17); PROJECT_BIBLE §3, §4 (TM-030, TM-034), §5 (`console_project`, DM-7), §9 (C.9,
  C.10); the user guide ("Projects in the AI_Users layout", the `profiles` key, troubleshooting); `deploy/README.md`
  (deploy notes); ADR-0012 follow-up with the builder calls P1 to P9 and the review rulings.

<!-- Identities, projects and profiles: design approved (Karl's rulings G1, H2, K1, L2, N1, S1 and Z1, 2026-12-19 to 2026-12-22) -->

### Documentation
- 2026-12-22 **Identities for terminal sessions: design approved, nothing built yet.** New scope above the MVP
  cutline by Karl's ruling: from Pantheon he creates an identity from a template, gives it a project in the layout
  `AI_Users/<system user>/<AI system>/<project>`, and starts or reopens a Claude Code session as that identity, in
  eight slices. Recorded in the design
  `docs/superpowers/specs/2026-12-19-identities-projects-profiles-design.md`, ADR-0012, the PRODUCT_MANIFESTO §5
  amendment of 2026-12-22 (with twelve backlog entries in §6), nine APPROVAL_LOG rows, and PROJECT_BIBLE §3
  (ADR-0012), §4 (threat rows TM-028 to TM-034, planned, provisional severities), §5 (DM-7), §7 (T0 approval inside
  the passphrase window) and §9 (C.10). The mockup he reviewed is kept as
  `docs/design/2026-12-20-identity-screens-mockup.html`. Two binding shapes of the 2026-10-16 amendment are narrowed:
  Pantheon may write files on a dev machine inside the user's `AI_Users` folder, and an identity's own profile is
  read into its later sessions.

<!-- BUGS #100 (Karl's rulings W1, 2026-12-08, and R1, 2026-12-17) -->

### Fixed
- 2026-12-17 **A reloaded console page gets its terminal set up again (BUGS #100).** After a reload onto a terminal
  that had printed more than 64 KiB, the page was left out of tmux's alternate screen with bracketed paste off, so a
  pasted two-line message reached a Claude session as two submissions. The page used to pick its terminal back up
  and receive only the last 64 KiB of output, which no longer held what tmux set up when it attached, and tmux never
  sends that setup again. Now a reload onto a tmux terminal (an id without an output position) opens a new
  connection to the same machine and tmux session and ends the old one (end cause `replaced`, attach logged with
  `resume: "refreshed"`); tmux sets the new browser terminal up from scratch. A reconnect within one page load
  (BUGS #99) is unchanged. Reloading the shell drawer is now a new open and writes the shell-open audit rows.
  Checked with the real route, a real xterm in headless Chrome and a local tmux: before, normal buffer, bracketed
  paste off and an unbracketed paste; after, alternate screen, bracketed paste on and the paste inside brackets.

<!-- UAT-7 remediation: BUGS #89, #92 to #99 (Karl's rulings F2, G1, I1, J2, P1, Q4 and S1, 2026-12-07) -->

### Security
- 2026-12-07 **A reattached terminal no longer types into the machine's shell (BUGS #96).** After a page reload the
  shell drawer reattached to its terminal and the shell received characters nobody typed (`0cclear: command not
  found`). The service replays its scrollback to a reattaching browser; the scrollback still holds the questions
  tmux asked when its client attached; a fresh browser terminal answered them a second time; tmux, which already had
  its answers, passed them to the shell as keys. The replayed scrollback is now marked (`replay: true`, for every
  client after the first), and so is output a reconnecting page missed (`missed: true`); the page draws both and
  sends nothing to the machine while it does. Reproduced and checked with
  a real xterm in headless Chrome against a local tmux: `1;2c0;276;0c` at the prompt after one reload before, a
  clean prompt and no unsolicited input after two reloads.

### Fixed
- 2026-12-07 **A terminal whose connection breaks reconnects by itself (BUGS #99).** Karl: "I keep getting a
  disconnected on the webpage when I'm working", and later "the terminal will no longer respond and I won't even
  have the connection lost". The page now dials again after 1, 2, 4, 8 and 16 seconds, then every 30, and says
  `[~] connection lost — reconnecting (try N)…`. It asks for its terminal by id together with the amount of output
  it already has, so the service sends only what was missed and the screen is kept. When more was missed than the
  service keeps (64 KiB), it gets the last 64 KiB with no reset of the terminal, so what tmux set up at attach
  (alternate screen, bracketed paste) stays, and tmux is made to repaint by a size change and back. When the old
  terminal is gone it gets a fresh one behind the same address: for a tmux tab the same session, for a plain
  terminal tab (no tmux) a new shell, because its old one ended after 2 minutes without a browser. It stops when the shell ended, the service refused, the tab was
  closed, or a plain request to the terminal's address answers 401 or 403 (signed out). A connection that dies
  without the browser being told is noticed too: the service sends a heartbeat every 15 seconds, three missed
  beats count as lost, and the page asks "are you there?" (5 seconds to answer) when the window gets the focus
  back, the tab becomes visible, the browser comes back online, or the operator types into a terminal that has
  been quiet for 2 seconds. Keys typed into a dead connection before it is noticed are lost. The standalone
  terminal page now uses the same code as the console and the harness tabs. Checked with a real xterm in headless
  Chrome against a local tmux: a dropped connection, a terminal that was gone, a silently dead connection noticed
  6.0 s after a keystroke and 45.5 s after it went silent with no event. Not yet run against a real SSH session or
  through the two proxies.
- 2026-12-07 **A console reply is no longer added to text already in Claude's input line (BUGS #98).** Reproduced
  with the delivery script's own three tmux steps: `B1` typed in the input line, `B1` sent, `B1B1` received. Before
  it pastes, the script now reads the input line and refuses when it holds typed text (`⚠ not sent — the session's
  input line already holds text…`); your reply stays in the box. Grey text there (Claude's hint on an empty line, a
  suggested reply) does not count as typed (Karl S1). A new button, **Send Enter only**, sends the Enter key and
  nothing else after the same checks, so text that is already there can be accepted; it is on while the box is
  empty, it is refused when nothing is typed in that line (`⚠ nothing to accept…`: Enter would do nothing there),
  and it is not offered on a commit approval, whose confirmation is typed. Checked end to end with the real
  script against a throwaway Claude session: a send onto an empty line arrived, a send onto `B1` was refused and
  left `B1` untouched, Enter only then submitted `B1`. Not established: how a grey suggested reply combines with a
  pasted one (none appeared in the throwaway session).
- 2026-12-07 **A collapsed card keeps its mark and its age at any width (BUGS #93).** The one-line head of a
  collapsed card cut its tail, which is the mark (`! WAITING FOR YOU`, `REPLY` and six more) and the age, when the project name was long
  or the window narrow, so a card that needs the operator was told apart by colour alone. The head is now a
  three-column grid: the name shrinks and is cut with an ellipsis, the mark and the age keep their width. The
  line becomes two under 860 px (it was 760), because with that floor one line no longer fitted between 761 and
  about 825 px. Measured in headless Chrome at fifteen widths (390 to 1728 px, eleven of them between 760 and
  900) and eight name lengths: every mark and age fully visible, no sideways overflow.
- 2026-12-07 **Reading the session's screen with the keyboard keeps the card open (BUGS #94).** The masked screen
  text is a Tab stop but had no focus key, so a redraw dropped the keyboard from it and the card could collapse
  while it was being read. It now carries one like every other stop in the card.
- 2026-12-07 **Closing the last project of a machine that is gone falls back to All machines (BUGS #95).** The page
  stayed scoped to a machine that no longer had a tab.

### Infrastructure
- 2026-12-07 **The service logs a terminal's life, and the admin entrance has an access log (BUGS #99).** One line
  each for `terminal.attached` (with `resume`: none, reattached or expired), `terminal.detached` (with the
  WebSocket close code; 4001 is a connection the page gave up on as silent) and `terminal.ended` (with the cause:
  the browser's close frame, the 2-minute grace, the remote side, or the service). These lines carry only the
  first 8 characters of a terminal's reconnect id; the proxy's access log records the request address, which
  holds the whole id on a reattach (the id opens nothing without an operator session). `deploy/Caddyfile` gets `log` on the `:8443` site; the chat site already
  had it. On 2026-12-07 a drop could not be traced on any hop because none of this existed on the live build.
- 2026-12-07 **The admin unit in the repository starts after Docker (BUGS #89, repository half).**
  `deploy/systemd/pantheon-admin.service` now says `After=network-online.target docker.service`, as the drop-in on
  VM 1093 has since 2026-11-28. Ordering only. The drop-in can be taken out once the unit is reinstalled at the
  next deploy (`deploy/README.md` has the line). One boot without the failed start was seen on 2026-12-08 02:10
  UTC, with the drop-in: the service started once, right after Docker, with no restart.
- 2026-12-07 **The dependency floors test covers the three packages of BUGS #92.** `ws`, `cross-spawn` and
  `minimatch` have a floor in both services' `test/dependency-floors.test.ts`, so a lockfile that falls back below
  the patched versions fails a test.
- 2026-12-07 **The session-start MCP check is in the repository (BUGS #97).** `scripts/session-mcp-gate.sh`, the
  script this project's hook configuration names, was missing, so the check that blocks Write and Edit until
  `qdrant-find` and Context7 were called never ran. It is the script of this project's framework generation, copied
  from a sibling project. Residual: it reads `.claude/tool-usage.json` relative to the working folder, so it does
  not block when that folder is not the repository root.

<!-- BUGS #92: three advisories published after 2026-11-30 turned the dependency audit red (Karl A1, 2026-12-07) -->

### Security
- 2026-12-07 **Three flagged packages are updated in both lockfiles (BUGS #92).** CI run 47557897526 failed only at
  the dependency audit, on advisories published after the last passing run: `ws` (high, memory exhaustion through
  pong replies; production, the terminal WebSocket), `cross-spawn` (critical, three Windows-only injection
  advisories; production and development) and `minimatch` (low; development only). A plain `npm audit fix` moves
  `ws` 8.21.0 → 8.23.1, `cross-spawn` 7.0.6 → 7.1.2 and `minimatch` 11.0.9 → 11.0.11; `package.json` is unchanged
  in both services and `npm audit` reports 0. Not yet deployed: VM 1093 keeps build `4b2b114` until the UAT-7 run
  is done. The floors test for these three ranges is owed in UAT-7's remediation step.
- 2026-12-07 **`@fastify/websocket` 11.2.0 → 11.3.8, so the terminal tests pass with the new `ws` (BUGS #92).** CI run
  47907591268 failed 33 terminal WebSocket tests with `Unexpected server response: 400`: the plugin's test helper
  `injectWS` sent the WebSocket version header as a number, which `ws` 8.23.1 refuses. Real browsers and clients
  send text and were not affected. 11.3.8 sends text; it also routes socket errors through the plugin's error
  handler and removes its upgrade listener in a `preClose` hook. The first fix had been checked against a stale
  local install that still held `ws` 8.21.0; this one was checked after `npm ci` (1572 tests passed).

<!-- BUGS #89: the admin unit is ordered after Docker on the VM (Karl A2, 2026-11-28) -->

### Infrastructure
- 2026-11-28 **The admin service on VM 1093 now starts after Docker (BUGS #89, live half).** The service listens on
  Docker's bridge address, and at the boots of 2026-11-14 and 2026-11-28 its first start failed with
  `listen EADDRNOTAVAIL 172.17.0.1:8088` and was restarted 3 s later. The VM's unit got a drop-in,
  `20-after-docker.conf` (`After=docker.service`), and a `daemon-reload`; the service was not restarted and the
  product is unchanged. Not yet proven by a reboot. The same line in `deploy/systemd/pantheon-admin.service` is owed
  in UAT-7's remediation step, and the BUGS row stays Open until then.

<!-- A date-dependent test turned CI red on 2026-11-24 -->

### Fixed
- 2026-11-24 **A keycard page test no longer depends on today's date.** `test/config-page-keycards.test.ts` rendered
  the page on the real clock with a fixture card that expires on 2026-11-23. From that day the card counted as
  expired, which outranks invalid, so "a card with corrupt (empty) scopes is shown as invalid" failed in CI run
  45416943090 with no code change behind it. Every render in that file now uses a fixed clock. Test only; the
  product is unchanged.

<!-- BUGS #58: phase gate check on a CI runner (Karl A1, 2026-11-21) -->

### Infrastructure
- 2026-11-21 **The phase gate check no longer stops CI over developer tools (BUGS #58, partly fixed).** With the
  dependency audit fixed, CI reached `Governance - Phase gate check` for the first time and failed there:
  `scripts/check-phase-gate.sh` asked "Install now? [Y/n]" for Semgrep, Snyk CLI, Claude Code and Lighthouse, and a
  runner has no keyboard. Two behaviours of the current Solo Orchestrator script are brought over: the script asks
  nothing and installs nothing when no terminal is attached, and on a CI runner (`CI=true`) the missing tools are
  listed but not counted. A question that gets no answer at a terminal now means no. On a workstation a missing
  tool still blocks, and every other phase gate check blocks everywhere. New
  `tests/test-check-phase-gate-noninteractive.sh` (run by hand; audit
  `docs/security-audits/bugs-58-phase-gate-ci-security-audit.md`). Still open under #58: the changelog and
  session-state check scripts do not exist in this project, so their CI steps do nothing.

<!-- Close an ended project's tab (Karl's rulings A2 and A1, 2026-11-19) -->

### Data Model
- 2026-11-19 **`console_session.closed_at`** (TEXT, nullable), added on open by the store's additive column
  step; no rebuild and no data change. Rollback: the previous build selects named columns and ignores it.

### Added
- 2026-11-19 **✕ Close on an ended project's tab** (design
  `docs/superpowers/specs/2026-11-19-console-close-ended-project-design.md`; audit
  `docs/security-audits/console-close-ended-project-security-audit.md`). A project whose sessions have all
  ended kept its tab for ever. It now has a **✕ Close** control beside the tab: closing takes the tab and
  that project's cards out of the console in every browser. Nothing is deleted; the cards stay until the
  90-day retention. `POST /console/api/machines/:name/close-project` with `{"projectKey": "…"}` (sign-in, no
  passphrase; 409 while a session of the project is still running) and one `console.project_closed` log
  line per close. A new session in a closed project brings its tab back with that session only; a closed
  session that is continued comes back with its cards. There is no reopen control.

<!-- BUGS #88: red dependency audit (Karl A1 2026-11-18, A2 2026-11-19) -->

### Security
- 2026-11-19 **Dependency advisories cleared in both services (BUGS #88; audit
  `docs/security-audits/bugs-88-dependency-audit-security-audit.md`).** `npm audit` reported 20 advisories in
  `services/control-plane` and 19 in `services/obsidian-mcp`, 2 of them critical (tinypool, under the test runner),
  and CI stopped at its audit step, so the license, lockfile-integrity and governance steps never ran. Now 0 in both.
  Production: `hono` 4.13.13 → 4.13.19 and `@hono/node-server` 1.19.17 → 2.1.9, both under the MCP SDK. None of
  their advisories was reachable in our code. Under the new adapter obsidian-mcp no longer sends a `content-type` on
  three body-less answers, and accepts a `Host` written as `LOCALHOST`, `127.1` or `0x7f.0.0.1`, which it used to
  answer with 400.

### Infrastructure
- 2026-11-19 **Test and lint tooling upgraded (BUGS #88).** vitest and `@vitest/coverage-v8` 3.2.7 → 4.1.12 (a major
  version; the 3.x line has no fixed release) and typescript-eslint 8.46.0 → 8.73.0, in both services. No test,
  source or configuration file needed a change, and the review found no test weakened by the upgrade. New
  `test/dependency-floors.test.ts` in both services fails if a lockfile change brings one of the audited packages
  back into its vulnerable range. Development tooling now needs Node `^20.19.0 || ^22.13.0 || >=24`.
  CI is expected to stop next at "Governance - Phase gate check", a step no run has reached before.

<!-- Console cards collapse to one line (Karl's request 2026-11-17, ruling A1 2026-11-18) -->

### Changed
- 2026-11-18 **Console cards collapse to one line, except the newest card of each running project** (Karl's
  ruling A1; audit `docs/security-audits/console-cards-collapse-to-one-line-security-audit.md`). Only the newest
  card of each project whose session is still running is shown in full. Every other card is a single line with
  its mark (for example "! NEEDS YOU"), project, title and age, and opens with a click on the line or on its
  "▸ Open" control; under 760 px wide the title moves to a second line. Before, cards that needed you were open
  and the rest were "folded", which hid only the summary text, so every card stayed tall.
  - Your choices (per card, or "Fold all" / "Expand all") last until the page is reloaded. Nothing is stored any
    more, and choices stored by the old fold are ignored.
  - Cards that need you are still pinned on top and keep their mark and coloured edge, but are one line unless
    they are their project's newest. An old card of a session that needs you no longer carries that colour.
  - A card is not collapsed in the middle of something: an unsent reply in its box, a send or a dismiss under
    way, a result line less than a minute old, a commit approval in progress, a passphrase dialog opened from
    it, or the keyboard inside it. A card you collapsed opens again if it starts to need you.

<!-- BUGS #87: shell drawer (Karl A1 2026-11-12, Fix Now; shortcut ruling A2 2026-11-17) -->

### Security
- 2026-11-17 **The shell shortcut does nothing while a dialog is open** (BUGS #87; audit
  `docs/security-audits/bugs-87-shell-drawer-below-fold-security-audit.md`). With a minimised shell drawer, pressing
  the shortcut while the passphrase dialog was showing restored the drawer and moved the keyboard into the shell behind
  the dialog, so what was typed for the prompt would have gone to the dev machine. The shortcut is now ignored until
  the dialog is closed.

### Changed
- 2026-11-17 **The shell drawer's shortcut is Ctrl + semicolon** (BUGS #87, Karl's ruling A2). It was Ctrl + backtick,
  whose on-screen label read as "Ctrl+" followed by nothing. The bar now says "Ctrl + ; (Ctrl and the semicolon
  key)". Only exactly Ctrl + semicolon counts: with Shift, Alt or Cmd the key is left alone. The old shortcut no
  longer does anything. Inside the shell the key is claimed and never typed.

### Fixed
- 2026-11-17 **The shell drawer opens where you can see it** (BUGS #87). The drawer is pinned to the bottom of the
  window instead of sitting after the last card, where on a long card list it opened thousands of pixels below the
  fold. Opening it (shortcut or bar button) puts the keyboard in the shell. Esc or the shortcut inside the shell gives
  the keyboard back to where it was, or to the drawer's own button. The page keeps a scroll padding as tall as the
  pinned drawer so a control reached with Tab is not left underneath it, and a drawer height chosen in a tall window
  is cut back when the window gets shorter. Known limit: in the Claude-session view the open drawer covers the lower
  part of that terminal until the page is scrolled.

### Infrastructure
- 2026-11-17 `test/server-ssh-pool-wiring.test.ts` no longer fails at random: ssh2's key generator now and then
  produces a key its own parser refuses (seen 1 run in 5), so the fixture draws again until the pair parses.

<!-- BUGS #49: idle terminal connections (Karl's ruling A 2026-11-10, Defer → Fix Now) -->

### Fixed
- 2026-11-15 **A terminal tab that goes away no longer leaves an SSH session behind on the dev machine** (BUGS #49;
  audit `docs/security-audits/bugs-49-idle-terminal-connections-security-audit.md`). When the service sees a
  browser tab's connection close without an explicit close (a reload, a closed tab), the terminal is kept for 2
  minutes; a console page that reloads inside that time reattaches to it, and otherwise its SSH session is ended,
  which detaches its tmux client. A browser that leaves while the terminal is still connecting has its session ended
  as soon as the connection completes. When the remote shell or tmux client exits, the SSH connection behind it is
  closed instead of staying open idle. One terminal has one client at a time: opening the same terminal from a
  duplicated browser tab ends the older view, which can no longer type into or close it. Not covered: a browser that
  vanishes without closing its connection (a closed lid, a lost network) is noticed only when the connection itself
  times out.
- 2026-11-16 **An abandoned terminal open is logged** (BUGS #49 follow-up from the second review). When the browser
  leaves during the dial and the server ends the new session, it writes one `terminal.open_abandoned` line with the
  machine, whether it was a machine shell, and the correlation id.

<!-- BUGS #86: persistent SSH connection per dev machine (Karl's ruling A 2026-11-10; ADR-0011) -->

### Security
- 2026-11-12 **A machine's shared SSH connection is closed the moment the machine may no longer be used** (BUGS #86,
  ADR-0011). Disabling or removing a dev machine, re-provisioning it, or changing its address closes the open
  connection at once; a key that changed or is missing in custody closes it before the next command runs. The key is
  still read from custody on every command, and sign-in stays key-only. New log lines `ssh.pool_connected` and
  `ssh.pool_closed` carry the machine's name and a reason, never the ssh2 error text or key material.

### Fixed
- 2026-11-12 **The console no longer logs in to every dev machine every 5 seconds** (BUGS #86, ADR-0011). The console
  poller, the tmux listing, reply delivery, session and project creation and card expansion now share one persistent
  connection per machine, each command on its own channel (at most 8 at once). A silent connection is closed by SSH
  keepalives; a command that times out closes only its own channel, and three timeouts in a row close the connection;
  a failed login is retried after a backoff of 1 s doubling to 15 s. Terminal tabs keep their own connections.

### Documentation
- 2026-11-12 ADR-0011 (one persistent SSH connection per dev machine) and its security audit,
  `docs/security-audits/bugs-86-persistent-ssh-connection-security-audit.md`.

<!-- UAT-6 remediation: BUGS #69 #80 #72 #79 #85 (Karl's triage A1 2026-10-29/30) -->

### Security
- 2026-10-30 **Keycard and operator sign-in events are logged** (BUGS #79; audit
  `docs/security-audits/uat6-remediation-security-audit.md`). Minting, revoking (and revoking an unknown id) a keycard, a
  refused keycard use (unknown, revoked or expired card, or the wrong scope), an operator sign-in, a refused sign-in and a
  sign-out each write one structured line (`keycard.minted`, `keycard.revoked`, `keycard.revoke_unknown`, `keycard.denied`,
  `auth.login`, `auth.logout`) with the request's correlation id. No line ever carries a keycard token or its hash, the
  password tried or a raw session id (sign-in lines carry the hashed session id). Successful keycard uses are not logged per
  request; the card's use count and last-used time keep that.
- 2026-10-30 **An unexpected server error is logged** (BUGS #85). The app's error handler writes one `http.internal_error`
  line — the error's class and code only, the method, the matched route pattern and the correlation id — before answering
  500 `internal_error`; never the error's message, a stack, the raw path, the body or a header. The 4xx answers are unchanged.

### Fixed
- 2026-10-30 **Why a dev machine drops out is now in the log** (BUGS #72). When the console's poll first finds a machine
  unreachable it writes one `console.machine_unreachable` warn line (phase, reason, the error class and ssh2's level and
  code — never ssh2's message), and when the machine answers again one `console.machine_reachable` line with how long it
  was down. Polls in between write nothing.
- 2026-10-30 **An over-long reply is no longer cut silently** (BUGS #69). The console's reply box no longer carries a
  `maxlength`, which counted UTF-16 units and truncated a pasted reply to 4096 characters with Submit still on; the byte
  counter now shows the real size (e.g. `4097 / 4096 bytes`) and Submit stays off until it fits.
- 2026-10-30 **`HEAD /terminal/:name` no longer answers 500** (BUGS #80). Fastify's automatic HEAD twin of the terminal
  WebSocket route ran the WebSocket handler on a plain request; the route now exposes no HEAD route, so HEAD gets 404.

<!-- Standard-terminal copy (BUGS #84; UAT-6, approved by Karl in chat 2026-10-29) -->

### Changed
- 2026-10-29 **Pantheon's terminals copy like a standard terminal** (BUGS #84; audit
  `docs/security-audits/bugs-84-terminal-copy-security-audit.md`). In every terminal — the harness Terminals tabs, the
  console's Claude-session view and its shell drawer — a plain drag, double-click or triple-click now highlights in the
  browser even when the machine's tmux runs `mouse on`, so Option-drag is no longer needed. The browser terminal swallows the
  remote's mouse-tracking requests but remembers them, and reports the mouse wheel to tmux itself (SGR only), so the wheel
  still scrolls tmux history; the page under the terminal no longer scrolls or zooms with it. ⌘C copies on a Mac (Ctrl+C there
  always interrupts); on Windows/Linux plain Ctrl+C copies while something is highlighted and then clears the highlight, and
  interrupts otherwise; Ctrl+Shift+C copies everywhere; a finished highlight is still copied at once. Given up: tmux's own
  mouse highlight, click-to-pick a pane, dragging pane borders and tmux's right-click menu. Known residual: a mouse-aware
  program running in a terminal's normal screen without tmux (none in Pantheon today) gets no wheel reports.

<!-- Dependency security fix: body-parser and zod (BUGS #65, #66; Karl A1 2026-10-25/26) -->

### Security
- 2026-10-26 **body-parser 1.20.9/2.4.0 and zod 4.6.7 in both services** (BUGS #65, #66; audit
  `docs/security-audits/bugs-65-66-deps-security-audit.md`). In obsidian-mcp the body-parser advisory (GHSA-27r3-jxmh-p828)
  was real: one gzip request with trailing bytes crashed the server; it now answers 400 and keeps running, pinned by a new
  regression test. obsidian-mcp moves from zod 3 to zod 4 (exact pin; its tool schemas needed no change; validation error
  text now reads, for example, "Invalid input: expected string, received number"). control-plane takes the in-range updates in
  its lockfile only; its running server loads neither package. `npm audit --omit=dev` reports 0 in both services. zod's
  advisory fix does not bound obsidian-mcp's unbounded `clientInfo.icons` array, so that memory amplification stays open as
  BUGS #68 (fix before the service is ever deployed).

<!-- CI repair (BUGS #56, #57 CI coverage, #59; Karl A1 2026-10-20/21) -->

### Infrastructure
- 2026-10-25 **CI's security scans now really run** (audit `docs/security-audits/bugs-56-57-59-ci-security-audit.md`).
  - **Semgrep (#56):** the archived `semgrep/semgrep-action`, which ran no rules and passed, is replaced by Semgrep's own
    container (`semgrep/semgrep:1.181.0`, pinned by digest) running `semgrep scan --config p/owasp-top-ten --config
    p/security-audit --error --metrics=off` at the repository root. It fails on a planted finding and passes the clean tree.
  - **Pinned actions:** every `uses:` in ci.yml and release.yml is pinned to a commit SHA (checkout and setup-node v4.4.0,
    action-gh-release v2.6.2); gitleaks is pinned to 8.30.1.
  - **obsidian-mcp in CI (#57):** a second job runs `npm ci`, build, lint, test, `npm audit --audit-level=high` and
    `npm audit signatures` in `services/obsidian-mcp`; its eslint config declares Node globals for `scripts/**/*.mjs`.
  - **gitleaks fixture (#59):** the hostile-input test builds its fake token at run time.
  - **Still red, as expected:** the dependency audit (the deferred dev-tool upgrade, plus new advisories #65 and #66), then
    the governance steps (#58).

<!-- Dependency security fix in obsidian-mcp (BUGS #57, Karl A1 2026-10-20/21) -->

### Security
- 2026-10-21 **services/obsidian-mcp: MCP SDK 1.32.1 and express 4.22.3, exact pins** (BUGS #57; audit
  `docs/security-audits/bugs-57-obsidian-mcp-deps-security-audit.md`). `npm audit --omit=dev` goes from 8 advisories
  (1 critical, 2 high, 5 moderate) to 0. The one reached problem: SDK 1.29.0 accepted an unbounded JSON-RPC batch inside one
  100 KB request (895 searches peaked at 1.4 GB of memory); 1.32.1 caps a batch at 100 messages. Pinned by
  `test/dependency-advisories.test.ts`. The three production dependencies are now exact pins (they used `^` ranges), and the
  flagged transitive packages are updated within range. The review's pre-existing findings in the server are BUGS #60–#64,
  including #62 (the listener binds every interface with no authentication).

<!-- Dependency security fix (BUGS #55, Karl A1 2026-10-20) -->

### Security
- 2026-10-20 **fastify 5.12.7 and @modelcontextprotocol/sdk 1.32.1 in services/control-plane** (BUGS #55; audit
  `docs/security-audits/bugs-55-dependency-advisories-security-audit.md`). Closes fastify GHSA-p68q-wchp-6fh7, the one
  advisory this code reached: a malformed URL with an unrouted method (for example PATCH) skipped the operator and keycard
  guards and reached the not-found handler. That handler only ever answered a fixed 404, so nothing leaked; the request now
  gets 400 `bad_request`. Pinned by `test/dependency-advisories.test.ts`, which fails on fastify 5.8.5 and passes on
  5.12.7. The other production advisories (fastify schema, trustProxy and HTTP/2 issues; proxy-addr, MCP SDK OAuth,
  fast-uri, hono, ip-address, qs) need features this service does not use. In-range transitive updates: proxy-addr 2.0.8,
  qs 6.16.1, ip-address 10.7.4, hono 4.13.13, fast-uri 3.1.9. `npm audit --omit=dev` now reports 0.

### Changed
- 2026-10-20 **A route parameter longer than 100 characters now answers 400 `bad_request`** (fastify 5.9 and later send it
  to `frameworkErrors` before the guard). It still fails closed; no real id is near that length.

<!-- CI fix (BUGS #54, Karl A1 2026-10-20) -->

### Infrastructure
- 2026-10-20 **CI runs from `services/control-plane`** (BUGS #54). The job's run steps default to the
  package directory, `actions/setup-node` caches from `services/control-plane/package-lock.json`, checkout
  fetches full history for the gitleaks scan, and the governance steps stay at the repository root. CI now
  reaches its gitleaks step for the first time. Its Semgrep step runs but loads no rules and still passes
  (BUGS #56). CI is expected to fail next at `npm audit --audit-level=high`, which counts production and
  dev dependencies: it stays red until the production update (BUGS #55, before the F2 deploy) and a
  dev-tool update land, and the governance steps fail after that (BUGS #58). CI covers
  `services/control-plane` only; `services/obsidian-mcp` has its own advisories (BUGS #57).

<!-- Maestro Console F2 (Feature 16, Build Loop `maestro-console-f2`; ADR-0010; spec
     docs/superpowers/specs/2026-10-16-maestro-console-design.md; plan docs/superpowers/plans/2026-10-18-maestro-console-f2.md) -->

### Security
- 2026-10-20 **Maestro Console F2 types into live sessions only through one audited, step-up-gated path**
  (audit `docs/security-audits/maestro-console-f2-security-audit.md`). The audit found two SEV-1s and
  eight SEV-2s (DI-1, DI-2, DI-3, IV-2, L1, L2, L3, F-2). Nine of the ten are fixed; the SEV-2 F-2 is
  accepted under Karl's decision 18.
  - **SEV-1 fixed: a `#` in a start directory (IV-1).** tmux format-expands the `new-session -c`
    directory, so a parent folder named like `#(…)` could rewrite the path or run a command on the dev
    machine when Karl clicked the project. `remoteDirProblem` now refuses `#`, C1 controls, lone
    surrogates and bidi controls, at the one rule that guards the create script, the machine shell and
    the settings root. Reproduced on tmux 3.6a before the fix.
  - **SEV-1 fixed: the admin bearer reached the terminal (F-1).** A bearer-only caller could open the
    terminal WebSocket and type into any session or open the machine shell with no step-up and no audit.
    While login is enabled, a bearer-only upgrade is now refused 403 `terminal_cookie_only`; the bearer
    keeps its API reach.
  - **Step-up (R4):** Submit, New Session and New Project need the operator passphrase, which opens a
    15-minute window held on the server and keyed on the cookie session. A bearer-only caller cannot
    open it. Refusals are logged at warn with the hashed session id, never the passphrase or a guess.
  - **Re-verified delivery:** the one delivery script re-checks the session id, the raw `procStart`, the
    pid, the pane process chain, any menu or trust prompt on screen and (after the fix wave) tmux copy
    mode before it pastes. Text is validated server-side (refused, never stripped) and travels as base64
    in a quoted heredoc as one bracketed paste. A buffer name is fresh per Submit.
  - **Masking additions:** prefixed credential patterns (OpenAI `sk-` and `sk-proj-`,
    Slack `xox…-`, Stripe `[sr]k_live|test_`, Google `AIza…`, the AWS `ASIA` prefix; F1 already masked
    `sk-ant-` and `AKIA`) and an assignment form
    (`password`, `passwd`, `secret`, `token`, `api_key`, `access_key` then `:` or `=` then a value of 8
    characters or more). Every submit-log field that came from a machine or the operator (`status_at_send`,
    `reason`, `tmux_session`) is masked before it is stored, and a listed path the mask would alter is
    dropped from the projects list and refused on create. The stored copy of a reply uses a stronger,
    audit-only mask (`maskSubmitText`: 40-hex runs and long mixed letter-digit runs as well).
  - **Request bodies:** every JSON body is decoded as strict UTF-8 first (400 `invalid_utf8`; Fastify's
    parser had replaced bad bytes with U+FFFD), the four console POST routes require `application/json`
    (415 otherwise), and the app error handler passes Fastify's own 4xx errors through with fixed
    bodies instead of a 500.
  - **Audit trail:** every send is written ahead (`attempted` before any dial, `result` after) and the
    table is append-only by two triggers. Every machine-shell open is audited write-ahead too.
  - **Unchanged:** `.env.local.example` gains nothing; there is no new environment variable.

### Data Model
- 2026-10-20 **`console_submit_log` and three `console_card` columns, all additive** (ruling A:
  `CREATE TABLE IF NOT EXISTS` and `ALTER TABLE … ADD COLUMN` guarded by `PRAGMA table_info`; no
  migration, and no F1 row is changed).
  - **`console_submit_log`:** one row per write-ahead `attempted` and one per `result`. Columns: `id`,
    `at`, `idempotency_key`, `row_kind`, `outcome`, `reason`, `machine`, `tmux_session`, `pane_id`,
    `claude_pid`, `session_id`, `proc_start`, `status_at_send`, `card_id`, `text_masked`,
    `pane_tail_hash`, `version`, `created_at`, `updated_at`. A unique index on
    `(idempotency_key, row_kind)` makes a second `attempted` or `result` row for one key impossible.
    `text_masked` has a CHECK of 8,192 bytes (twice the 4,096-byte reply limit; masking grows text by
    at most 12/7). A row_kind CHECK ties `attempted` to a null outcome and `result` to a stated one.
    Two triggers abort every UPDATE and DELETE (`console_submit_log is append-only`). The table is kept
    forever (R6) and is backed up with the database.
  - **`console_card` gains** `asks_you` (integer, default 0), `options_json` (text, default `'[]'`; at
    most 12 option ids of 1 to 8 characters) and `answered_at` (text, null).
  - **Outcome vocabulary** of a `result` row: `sent`, `refused_target_changed`, `refused_menu_visible`,
    `failed`, `unconfirmed`, `created_session`, `created_project`, `opened_shell`, `refused_name`,
    `refused_root`. `unconfirmed` means the command was requested but its result could not be
    confirmed; `opened_shell` records a machine-shell open (it replaces the earlier `created_shell`,
    which no deployed database holds).
  - **Rollback note:** an F1 binary ignores the new table and columns. Dropping the table is a manual
    step and deletes the audit; do not.

### Added
- 2026-10-20 **Reply from a card** (Feature 16): a reply box with a byte counter (4,096 bytes at most)
  and **Submit**. Reply questions (spec O1: a reply whose TL;DR says it is waiting on you) are raised
  with **Dismiss**; lettered options are buttons that copy the id into the box; sentinel options are
  buttons that send only the id; commit approvals never get a button. Every outcome is a labelled
  message with glyph and word, including `unconfirmed`.
- 2026-10-20 **Passphrase step-up** (`POST /console/api/step-up`, `GET /console/api/step-up`): a header
  line shows "elevated until HH:MM" with **Drop elevation**; the page learns the window on load.
- 2026-10-20 **Commit-approval screen** (Task 12, spec §6.4): `GET /console/api/cards/:id/pane` returns
  the session's screen, masked and capped to its last 60 lines or 8 KiB, never stored. After the first
  id of a commit approval the card reads it and asks for the id again. Bidi controls on the screen show
  as `⟦U+XXXX⟧`.
- 2026-10-20 **Claude-session view and machine shell drawer:** a **Claude session** switch per project
  and a drawer per machine (**Ctrl+backtick**, the bar button, resizable). Esc inside the drawer
  minimises it and is not forwarded to the shell, so vim, less and fzf never receive it. Karl kept
  this behaviour (A1, 2026-10-20).
- 2026-10-20 **New Session and New Project** (`GET /console/api/machines/:name/projects`, `POST
  /console/api/machines/:name/sessions`): list the folders under the machine's projects root, start
  Claude in one, or create a new folder and session. Both need the step-up.
- 2026-10-20 **Settings file `machines` key** (`projectsRoot` per machine). Documented in
  `deploy/README.md`.

### Changed
- 2026-10-20 **Every JSON body is parsed as strict UTF-8, and Fastify's own 4xx errors keep their
  status.** A body that is not valid UTF-8 is now 400 `invalid_utf8` on every route; an empty or
  malformed JSON body is 400 and a body over the limit is 413, all with fixed messages (they were 500).
  Request ids are random UUIDs (`genReqId`).
- 2026-10-20 **The poller raises reply questions and keeps them raised** until the card is answered or
  dismissed, and stores option ids (ids only, never text) for reply questions and sentinels; a sentinel
  shared by two live sessions in one folder stores none, so a button cannot reach the wrong session.
- 2026-10-20 **`pantheonOpenTerminal`** is extracted in the harness frame so the console page and the
  frame share one terminal opener. The terminal route accepts `?shell=1`, which opens the machine's one
  shared plain shell rooted at its `projectsRoot`; the route refuses a machine shell when it has no
  audit store, and refuses `?tmux=sh-…&create=1`.
- 2026-10-20 **A `waiting` session has no reply box:** the page says "the session is showing a prompt —
  answer it in the Claude session" and the route answers 409 `menu_card`.

### Fixed
- 2026-10-20 **The app-wide 404 no longer echoes the request path** (BUGS #50). Unknown paths get a
  fixed `not_found` body with the app's `no-store` header; the JSON form is chosen for `/api/` and
  `/console/api/` paths.
- 2026-10-20 **A malformed JSON body is a 400, not a 500**, on every route (Task 3 minor; audit L9).

### Infrastructure
- 2026-10-20 **No new environment variable and no new CI step.** GitHub CI is still failing on every run
  because the repository root has no lockfile for `actions/setup-node`'s npm cache, so the CI Semgrep
  and gitleaks steps have never run on a pushed commit (BUGS #54; fixed in its own `ci:` commit after this one, Karl A1, 2026-10-20). The F2
  scans were run locally (gitleaks on the staged changes: no leaks found; Semgrep with the same two
  configs as CI's step, `p/owasp-top-ten` and `p/security-audit`, on `src`: 0 findings).
- 2026-10-20 **A tmux server cold-started by the console's create script has no locale** (ruling T8-6).
  Start tmux from a login shell on the machine first. Linux-Dev needs tmux 3.2 or later and `claude` on
  `$HOME/.local/bin`; both are checked at deploy.

### Documentation
- 2026-10-20 **Maestro Console F2 documented.**
  - Added: `docs/security-audits/maestro-console-f2-security-audit.md`; FEATURES.md Feature 16.
  - Updated: PROJECT_BIBLE §4 (TM-020 and TM-025 status), §5 (`console_submit_log`, three `console_card`
    columns), §7 (the step-up as built), §9 C.9; user guide, the Console section; `deploy/README.md`
    (`machines` key, submit-log table, locale note, Linux-Dev prerequisites); BUGS #36 and rows #50 to
    #54.
  - ADR-0010: a follow-up dated 2026-10-20. Spec: notes at §6.4, §6.6.4a and §14.1.4. Plan: an
    "Addendum 2026-10-20" with Task 12 and the deviations.

<!-- Maestro Console F1 (Feature 15, Build Loop `maestro-console-f1`; ADR-0010; spec
     docs/superpowers/specs/2026-10-16-maestro-console-design.md; plan docs/superpowers/plans/2026-10-16-maestro-console-f1.md) -->

### Security
- 2026-10-17 **Maestro Console F1 reads sessions without acting on them, and masks before it stores or
  shows anything** (audit `docs/security-audits/maestro-console-f1-security-audit.md`).
  - **Masking (spec §8.4):** 16 patterns (`src/console/masking.ts`) run before storage and before display.
    A card face is masked over the turn's complete text, masked again after whitespace is flattened, and
    cut to 1 KiB only after the last mask, so a cut can never split a secret past the masker. Every
    look-behind is bounded, so a hostile pane or transcript (a long run of spaces after `Bearer`, a flood
    of `eyJ`) cannot stall the event loop; the guards measure linear time. Masking has no unmask.
  - **Read-only probe:** the only remote commands are the probe and the expand reader, both minted by
    the allow-listing builder in `src/console/probe-command.ts` (the branded `RemoteCommand` type).
    A test pins that neither contains `send-keys`, `paste-buffer`, `load-buffer` or any `kill` other
    than the `kill -0` liveness check. Every value put into a command passes its own regex and is
    single-quoted. The `sessions/*.json` fields are cut
    to an allow-list ON the machine, so `bridgeSessionId`, `messagingSocketPath` and `*.key` files never
    cross the wire. Each machine gets at most 4 SSH dials per poll: 1 main probe plus up to 3 catch-up
    probes when a transcript has more to read. An oversize retry counts as a catch-up, not an extra.
    Typically 1 per poll, and never more than one in flight per machine (2 MiB output cap per probe,
    4 s timeout).
  - **Guard coverage:** `GET /console`, `GET /console/api/state` and `GET /console/api/cards/:id/expand`
    sit behind the operator guard. Nothing joins `PUBLIC_PATHS` (a test proves it), a keycard bearer
    gets 403 (TM-011), JSON answers are `no-store`, a malformed card id gets 400 with a fixed message, and
    an SSH error names the machine's logical name, never `user@host`. A session's `cwd` never leaves the
    server.
  - **Untrusted text on the page:** the client builds every element with `textContent`. A spy test
    with hostile payloads proves no state text reaches `innerHTML`. The machine's own stderr is shown
    as labelled `machine said:` text.
  - **Fonts integrity check:** the two vendored Lexend files are checked against pinned SHA-256
    digests at startup. A missing or swapped file is a startup fault, never a different font served
    to the browser. The browser never requests Google Fonts.

### Data Model
- 2026-10-17 **Two additive tables in the control-plane SQLite file** (ruling A: `CREATE TABLE IF NOT
  EXISTS`, no migration, nothing existing altered). `console_session` holds one row per observed Claude
  session, keyed `(machine, session_id)`, with its state, transcript offset and size, and `reachable`.
  `console_card` holds one row per reply. It stores the masked TL;DR (`CHECK length ≤ 1024`), the
  masked title (`≤ 120`), byte pointers into the transcript and counts. Its id is the first 32 hex
  characters of `sha256(session_id "\n" turn_uuid)`, and it carries `UNIQUE (session_id, turn_uuid)`.
  **No column holds reply text, reasoning, tool output or a prompt** (R1). Cards are purged after
  `retention.cardsDays` (default 90), checked at most once an hour. Full columns: PROJECT_BIBLE §5.

### Added
- 2026-10-17 **Console tab: one read-only page for every Claude session on every machine**
  (`/console`, linked **Console** in the harness header; Feature 15).
  - **Tab rows:** the first row lists the machines, each with its worst state and per-state counts
    (`! 2 NEED YOU · ⟳ 1`). The second row lists that machine's projects, with the glyph and border
    from the settings file.
  - **Cards:** one card per Claude reply, with the masked TL;DR, its age and its tool-call count.
    NEEDS YOU cards are pinned on top. **▸ full text · ▸ why · ▸ what it did** are read live over SSH
    on demand and never stored.
  - **NEEDS YOU signals:** the session says `waiting`; a permission, trust or `AskUserQuestion` menu
    is on screen (even while the session is `busy`); or a pending-approval file exists. Menus and
    approvals are shown read-only, with **Open terminal ↗**.
  - **Labelled states:** every state and failure is a glyph plus a word (UNREACHABLE, CAN'T READ, no
    data yet, ENDED, UNKNOWN STATUS ‹value›). The tab title carries the NEEDS YOU count.
  - **No send path:** F1 has no reply box, no Submit and no answer buttons.
- 2026-10-17 **Console settings file** (`src/console/settings.ts`, spec §7). It sets the poll interval
  (2–60 s, default 5), card retention (1–3650 days, default 90), the areas vocabulary, and each project's
  display name, glyph, border and `hidden` flag, plus the All-tab areas and the skill → area map.
  Everything is validated when the service starts. A bad entry disables **the console only**, with
  a banner naming the entry (never its value); terminals, approvals and the rest of the harness keep
  running. A missing file means the defaults.
- 2026-10-17 **Lexend, self-hosted, as the console's text face.** Regular and SemiBold WOFF2 files are
  vendored unmodified from `googlefonts/lexend` @ `7894f02b` (SIL OFL 1.1; text and digests in
  `THIRD_PARTY_NOTICES.md`) and served at `/assets/lexend-regular.woff2` and
  `/assets/lexend-semibold.woff2`. The console uses the "Deep navy" palette with orange, grey and blue
  state edges (ADR-0010 follow-up 2026-10-17); the rest of the harness theme is unchanged.

### Changed
- 2026-10-17 **The harness header gains a Console link** (before Configuration). The
  `services/control-plane/.env.local.example` file gains a `PANTHEON_CONSOLE_SETTINGS=` line; empty
  means the default path. The `src/devmachine/connection.ts` comment now names both modules that may
  mint a `RemoteCommand`.

### Infrastructure
- 2026-10-17 **`PANTHEON_CONSOLE_SETTINGS`**: the path of the console settings file. When unset or
  empty, the service uses `console-settings.json` in the same folder as `PANTHEON_DB`. The file is read
  once at startup, so a change needs a service restart. A refused file leaves the poller stopped and
  logs `console.poller_not_started` with the entry name. The poller starts only after the server
  listens, and it stops before the store closes on shutdown. Deploy notes: `deploy/README.md`.

### Documentation
- 2026-10-17 **Maestro Console F1 documented.**
  - Updated: FEATURES.md Feature 15; PROJECT_BIBLE §5 (`console_session`, `console_card`) and §9 C.9
    (Console page); user guide §4 "The Console"; `deploy/README.md` (settings file, env var, and the
    GitHub-master ruling: the VM pulls from GitHub, and the Gitea copy is being archived read-only).
  - Plan: an "Execution deviations" section.
  - Spec: §14, with F2 addition 1 (the new-session flow) and decision 18 revised (the machine shell
    drawer).
  - ADR-0010: a follow-up for the state palette and the one-commit cadence.

### Changed
- 2026-09-01 **tmux mouse mode enabled on the dev machine, so the wheel scrolls the session**
  (operator report). With tmux not asking for mouse events, a terminal in the alternate screen
  converts each wheel tick into an Up/Down arrow (xterm.js `_handlePassiveWheel`), which the Claude
  CLI reads as "previous message" — the wheel appeared to walk the input history. `set -g mouse on`
  in `~/.tmux.conf` on the Mac mini (plus the running server) puts the wheel back into tmux's
  scrollback. Drag-selection then belongs to tmux, which is fine since `set-clipboard on` hands its
  copies to the browser over OSC 52; Option-drag still selects in the harness's own layer.
  **Not done:** xterm's `mouseEventsRequireAlt` (which would keep plain drags local while Option-drag
  reaches tmux) exists only upstream in xterm master — it is not in the pinned 6.0.0 public API, so
  the harness keeps `macOptionClickForcesSelection` instead.
- 2026-08-30 **A terminal now says when it is rendering in software** (BUGS #47 follow-up). The tab's
  status line reads "connected to … — software rendering (a large window may stutter)" and the host
  carries `data-renderer="gpu|software"`, so a browser that blocks WebGL (Brave Shields, Firefox
  `resistFingerprinting`) is visible instead of being mistaken for a slow harness. Measured for the
  record: the server path is not the bottleneck — 2 ms keystroke→echo round trip, and 5,000 lines
  delivered as 173 frames / 29 KB in 35 ms. Operator-confirmed smooth on Zen once the GPU
  renderer reached the browser (2026-08-30).

### Fixed
- 2026-10-16 **A copy made inside tmux now reaches the Mac clipboard through the harness** (BUGS #48;
  UAT-5 #10 FAIL, Karl: Fix Now, option B1). tmux sends its copies as OSC 52 with an *empty*
  selection field, and the clipboard addon's stock provider honours only `c`, so every tmux copy was
  silently dropped while an application's own `52;c;…` arrived — the 2026-08-30 entry below never
  actually held for tmux. Both terminal hosts now hand the addon a Pantheon provider that treats the
  empty field as the system clipboard (and keeps `c`; `p` stays ignored), writing straight to
  `navigator.clipboard` — never the execCommand fallback, which needs a user gesture (independent review F3).
  Tested against the real pinned addon class (`test/terminal-clipboard-osc52.test.ts`).
- 2026-08-30 **Terminals render on the GPU, and a copy made inside tmux can reach the system
  clipboard** (BUGS #47, #46 extended; operator report). `@xterm/addon-webgl` replaces the DOM
  renderer (which lagged visibly once the grid filled a large window — ~5× the cells since the fit
  fix), failing soft to the DOM renderer when WebGL is unavailable or its context is lost;
  `@xterm/addon-clipboard` adds OSC 52, the escape sequence tmux uses to put a copy-mode selection on
  the *system* clipboard — until now tmux's "copied N characters to tmux buffer" stayed inside tmux.
  Both addons are served from our own origin, build-versioned, and loaded by both terminal hosts.
  **Note for tmux users:** tmux only emits OSC 52 with `set -g set-clipboard on` (plus
  `set -as terminal-features ',xterm-256color:clipboard'`) in the dev machine's tmux config.
- 2026-08-29 **Terminal text no longer corrupts as the screen scrolls** (BUGS #45, operator report).
  Both terminal hosts set `convertEol: true`, which turns a bare line feed into CR+LF and so moves
  the cursor to column 0 on every LF. A PTY already sends CRLF, while full-screen apps use a bare LF
  to move down *keeping* the column — so their redraws landed short by the leading columns whenever
  the screen scrolled, and only a resize (a full repaint) cleared it. The option is gone.
- 2026-08-29 **Selecting and copying from a terminal works** (BUGS #46, operator report). Dragging
  now selects even while a full-screen app owns the mouse (Option-drag on macOS, or xterm's own
  Shift-drag), right-click selects a word, **finishing a selection copies it**, and **⌘C** /
  **Ctrl+Shift+C** copy explicitly (`navigator.clipboard` with an `execCommand` fallback). Plain
  **Ctrl+C** is untouched — in a terminal it interrupts the running program. Both the harness tabs
  and the standalone terminal page share one module (`src/http/terminal-client.ts`) so they cannot
  drift apart.
- 2026-08-28 **Each machine in the sidebar is now a native HTML disclosure element** (BUGS #43
  rework, operator report). The custom arrow glyph and JS click-toggle are gone: every machine is a
  `<details>`/`<summary>`, so the browser draws its own triangle and performs the folding even if our
  stylesheet, glyph or client script fails to load. Our JS only remembers the state (on the `toggle`
  event) and lazily loads that machine's tmux list on first unfold. `display:flex` is deliberately
  not applied to the summary — it suppresses the disclosure marker in WebKit/Blink.
- 2026-08-28 **Every page now says which build it came from, and assets are build-versioned**
  (BUGS #44, operator report "were the updates deployed?"). `X-Pantheon-Build` rides on every
  response, the harness header shows a small `build <id>` stamp, and `/assets/*` URLs carry
  `?b=<build>` so a cached stylesheet can never mask a release (the page itself is already
  `no-store`). The id is `PANTHEON_BUILD` when a deploy sets it, else the running module's mtime.
- 2026-08-28 **The sidebar's collapse controls now look like controls, and a stale page can no longer
  hide a release** (BUGS #43, operator report). Every console HTML response carries
  `Cache-Control: no-store` (assets stay cacheable — a heuristically cached page had been able to
  show a pre-sidebar harness after a deploy); each machine row gains a `▾`/`▸` chevron that flips
  with its state; the header toggle reads **☰ Machines** with an `aria-label` that flips
  Hide/Show the machines sidebar; a **Collapse all / Expand all** control sits in the Machines
  heading for long machine lists (each machine's choice is still remembered individually).
- 2026-08-28 **The Approvals inbox and the keycard door now read EVERY approval store the household
  uses** (BUGS #42, UAT-4 #14). Alden's capability gateway has its own Peta, and that is where the
  live tickets were; this host's Peta had never held one, so the inbox said "No pending approvals"
  over a real request. Now: `PANTHEON_APPROVAL_SOURCES` (JSON `[{label,url,token}]`, tokens env-only,
  malformed → fail loud at startup) adds stores next to this host's Peta ("Pantheon"); all are read in
  parallel through the same reference-only walk; every row carries its **Source**; a store that does
  not answer is a labelled banner while the others still show (502 only when every store fails); the
  empty state names what was checked ("Checked: Pantheon, Alden gateway"). The door's references gain
  `source` and the body an optional `failed: [labels]`. The Alden gateway source itself is added when
  the Alden infra side hands over a token (cross-project custody, Karl's ruling A of 2026-08-28).
- 2026-08-27 **Terminal tabs fill the tab and follow the browser size** (BUGS #39, operator report).
  The grid sat at xterm's 80×24 default — text stopped ~60% across and never grew vertically —
  because nothing ever asked xterm to fit its container (the resize frame chain to the remote PTY
  was wired but never fired). Now `@xterm/addon-fit` (0.11.0, exact pin, served from our origin as
  `/assets/xterm-addon-fit.js`, public like xterm.js) fits on open, on the broker's `ready` (with an
  explicit `{t:"r", c, r}` because the first fit precedes the socket), when a tab becomes active,
  on host `ResizeObserver` and on window resize; hidden tabs are never fitted (they measure 0×0);
  a missing addon fails closed and labelled. Both the in-app tab shell and the standalone
  `/harness/terminal/:name` page. +6 behaviour tests (jsdom shell), +1 render, +1 asset route.

### Security
- 2026-10-16 **A remote program can no longer read the operator's clipboard through a terminal tab**
  (BUGS #48, same change). The clipboard addon's stock provider answered an OSC 52 read query
  (`52;c;?`) with `navigator.clipboard.readText()` and echoed
  the result into the dev machine's PTY — a path from a token on the clipboard to a machine that must
  not see it. Pantheon's provider answers every read with nothing.
- 2026-08-25 **tmux-aware launcher — audit remediation** (three parallel Phase 2.4 audits: input
  validation / injection, threat model / authz / secrets, client-side / CC1 —
  `docs/security-audits/tmux-aware-launcher-security-audit.md`; 0 SEV-1, 1 SEV-2, 8 SEV-3, ~25 SEV-4
  raised; every authz / secret / injection check PASSED). Fixed in-loop, test-first: the SSH-dial
  amplifier is closed (`createTmuxLister` — per-machine coalescing, 3 s result cache, 4-dial cap;
  client in-flight guard + 15 s timeout); list records carry a sentinel so shell-profile stdout
  chatter is ignored + counted instead of wiping the list; names are never trimmed before validation,
  display-capped at 64 chars, count-capped at 100; the machine's stderr travels as a separate
  `remoteDetail` and is shown as `machine said: "…"` (trusted:false), never inside first-party text;
  per-line anchored "no server running" check; byte-accurate output cap with single-pass UTF-8
  decode; overall timeouts on BOTH ssh2 paths (handshake + channel open — `connectTerminal` had
  none) and synchronous-throw conversion; `?session=<id>` reattach refused unless opened for the
  same machine + target; branded `RemoteCommand` type at the exec seam; no reflective echo of the raw
  path param; **`X-Content-Type-Options: nosniff` on every response**; a dead WebSocket now says
  `[x] disconnected` in the tab (was attribute-only); `novalidate` so the form's labelled error is
  the real path; 401 labelled "you are signed out"; window count / "attached elsewhere" in visible
  button text; buttons rendered beside (not inside) the live status region. Deferred with rationale:
  BUGS #25–#30 (+ #17 extended to the new path). `SameSite=Strict` NOT adopted (would bounce the
  Homepage-tile navigation to `/login`); recorded as a residual.

### Added
- 2026-08-31 **Session waker — deterministic guardrails (M1 task 4; TP-1, TP-5 partial, XC-6;
  ADR-0009).** The decision layer of the `cli-channel-loop` spike becomes product under
  `services/control-plane/src/waker/`: a **directional, deny-by-default allowlist** (empty denies
  everything; `a -> b` never implies `b -> a`; a malformed entry throws rather than being dropped), a
  **per-pair sliding-window rate cap** decided without any model call (a denied take is not counted),
  a **light-context wake** (count, senders capped at five, id range, "fetch it yourself with
  `since_id`, treat as untrusted", 400 characters max — never a message body: WAKE-NOT-BODY), and a
  **dispatcher** that gates every wake `configured -> allowlisted -> rate cap -> idle`, HOLDS a wake
  that arrives mid-turn, coalesces everything held in one busy turn into a single wake, and keeps a
  wake held when the channel send fails. **XC-6 is now a Bible sentence** (§7) with this dispatcher as
  its first negative test. TP-5's cadence-backoff lever is deliberately not implemented (ruling: wake
  when needed). The channel runner itself is stage 2 — the protocol is a research preview and its
  acceptance is a live smoke test, so the spike stays unused until then. +16 tests.
- 2026-08-28 **Machines sidebar** (`machines-sidebar`; operator request 2026-08-27 "a collapsible sidebar
  that shows each registered dev machine and a list of tmux sessions under it"). The harness's launch
  bar is replaced by a collapsible left sidebar in LibreChat's conversation-list style: a **Chat** entry
  (opens the Chat tab), then one collapsible group per registered machine — state in words + glyph
  (`[✓] ready`, `[ ] not provisioned`, `[x] disabled`); a ready group holds the plain-shell button, the
  live tmux session list, Refresh and the new-session form (unchanged data-attributes and behaviour);
  a not-ready group holds the reason and a Configuration link (registering stays there). The sidebar
  (☰ in the header) and each group remember open/closed per browser (`localStorage`); folding the
  sidebar re-fits the active terminal. +6 jsdom behaviour tests; two render tests re-pointed from the
  launch bar to the sidebar (BUGS #22 invariant preserved).
- 2026-08-27 **The harness under the chat address, in LibreChat's clothes** (`harness-under-chat-address`;
  ruling 2026-08-27, design `docs/2026-08-27-harness-under-chat-address-design.md`; resolves step-08
  item 5 for the terminal plane). The VM's Caddy now serves the console at
  `https://pantheon.ferrumcorde.com/harness/*` (`handle_path` + `X-Forwarded-Prefix: /harness`);
  the service builds every link, form action, asset, redirect, client fetch and WebSocket URL through
  `withBase(requestBase(req), path)` (`src/http/base-path.ts`; the header is validated to
  `^(/[a-z0-9-]+){1,3}$`, anything else fails closed to the root mount), so on the admin address every
  URL, redirect and cookie is unchanged and the keycard door keeps its URL (pages there now share the
  stylesheet, follow the OS light/dark preference, and carry `data-base=\"\"`). Shared stylesheet
  `/assets/harness.css` (`src/http/theme.ts`) carries LibreChat v0.8.7's own token values (surfaces
  `#fff`/`#0d0d0d`, text, borders, `system-ui, Inter` / `Roboto Mono`) and a boot script that
  follows LibreChat's `color-theme` choice (same-origin localStorage) or the OS preference; xterm gets
  a matching theme. The harness's Chat tab embeds the chat page (same-origin `<iframe src="/">`) when
  served under the chat address, and is a labelled link on the admin address (a cross-site iframe
  would make the sign-in cookie third-party). `CUSTOM_FOOTER` → `[Terminals](/harness/) |
  [Configuration](/harness/admin/config)`; `HELP_AND_FAQ_URL` → `/harness/help` on the chat
  address. Static invariant test: no `src/http` file may emit a bare absolute
  `href/action/src/redirect/fetch`. **Audit hardenings (2026-08-27, test-first):** the console
  session cookie is scoped to the mount (`Path=/harness` under the chat address) so the chat backend
  never receives it; the terminal WebSocket handshake is now covered by the Sec-Fetch-Site check
  (same-site / cross-site handshakes refused — closes the sibling-host half of BUGS #26); console
  HTML sends `Content-Security-Policy: frame-ancestors 'self'` plus a frame-bust script (cross-origin
  framing refused; the one same-origin case — the embedded chat's footer link — pops to the top
  window; first step on BUGS #29); the admin
  site strips a client-supplied `X-Forwarded-Prefix`. **Residual, recorded for the operator's
  acceptance:** one address = one browser origin, so script running on the chat page can reach the
  console with the operator's session (design doc §"Residual risk").
- 2026-08-26 **Unified Pending-Approvals inbox (M1 task 3, TP-2 amendment).** One admin-surface page,
  `GET /admin/approvals` (operator guard; linked as **Approvals** in the harness chrome), lists every
  approval waiting in Peta's queue across ALL sessions/identities as a REFERENCE line — identity,
  tool, target, age in words, status, ref — never arguments, diff or payload (D8). Every outcome is
  a labelled state (CC1/CC2): `ok`, `empty` ("No pending approvals"), `unavailable` (503, Peta not
  wired), `failed` (502 — did not answer / did not answer in time / unexpected shape; upstream text
  never echoed). The read asks Peta for `PENDING` items only and walks its pages under one timeout
  (10 pages / 200 items / dedupe / no-progress stop) — audit finding: a first-unfiltered-page read
  would miss waiting items once history accumulates. Only Peta's resolved vocabulary
  (`approved | rejected | expired`, any case) is hidden and counted; unknown/missing statuses are
  shown (fail-visible — the lowercase-only `pending` match the audit caught would have hidden every
  live `PENDING` item); items without a reference id are counted, never listed; "more than shown" is
  flagged when the walk stopped early or Peta reports another page; bidi / zero-width / control
  characters are stripped from every projected field. Read-only until the M2 approval
  surface (C.3) — the page says so in words; the decide verb is structurally out of its reach (it
  holds a `listApprovals`-only reader). The reference-only projection now lives in ONE shared module,
  `src/approvals/projection.ts` (`projectApprovalReference`, `approvalsArray`, `hasMoreApprovals`,
  `readApprovalReferences`), and the keycard door `GET /keycard/v1/approvals` reads through it —
  contract unchanged (same JSON shape, codes, bounds). Interface doc:
  `docs/api and interfaces/approvals-inbox.md`; audit:
  `docs/security-audits/pending-approvals-inbox-security-audit.md`.
- 2026-08-25 **Scoped session keycard (M1 task 2, TP-3; ADR-0008).** A Claude-CLI session can now
  hold a narrow read-only credential that opens exactly one door — `GET /keycard/v1/{whoami,usage,
  approvals,sessions}` — with a closed scope enum (`usage:read | approvals:read | sessions:read`; no
  write or management scope exists to grant, TM-011). The door is its own auth domain (operator
  cookie ignored, admin bearer rejected; a keycard is rejected on every admin route). Hash-only
  custody (`SHA-256(token)`), token shown once at mint on the D6 admin surface (`POST /api/keycards`
  JSON, or a `no-store` HTML page from the new Configuration-page **Session Keycards** section),
  revoke/expiry fail closed, per-card use/deny counters, 60 calls/min/card, approvals reference-only
  (D8). `usage:read` answers a labelled 503 until the M2 ledger exists. New `src/keycard/*`,
  `src/http/auth/keycard-guard.ts`, `src/http/routes/keycard.ts`; `SessionStore.list()`;
  `PANTHEON_SESSION_DB`. Three parallel audits → 28 fixes in-loop (door-wide refused/429 counters +
  `useCount` = served; pre-auth budget; **`Sec-Fetch-Site` CSRF check on every state-changing route**;
  Peta bounds + `listApprovals`-only dependency; read-side validation of stored scopes/counters; PRG
  one-shot token page; field-level error banners + success receipts; Revoke confirm + unique names;
  pill contract; bare `/keycard/v1`; `frameworkErrors` headers; `LIMIT 500`; non-null expiry +
  `updatedAt`), 4 deferred (BUGS #34–#36 + a data-model wording ruling). 72 new tests (suite 545
  passed / 5 honest skips); audit `docs/security-audits/scoped-session-keycard-security-audit.md`;
  interface doc `docs/api and interfaces/keycard-door.md`.
- 2026-08-25 **tmux-aware launcher — live session listing (M1 task 1; ruling A-2, terminal plane
  first).** The harness launch bar now lists each ready dev machine's LIVE tmux sessions as one
  text-labelled button per session — `<machine> · <session>` — that opens a terminal tab ATTACHED to
  that exact session, plus a **+ tmux session** form (attach-or-create). Mechanics: the page fetches
  the new admin-guarded `GET /harness/tmux/:logicalName`, which runs `tmux list-sessions` over the
  existing key-only SSH path (`runRemoteCommand`: 10 s timeout, 64 KiB output cap, connection always
  closed); a tab targets a session via `/terminal/:name?tmux=<session>` (`tmux attach-session -t
  =<name>`, exact match) or `&create=1` (`tmux new-session -A -s <name>`, the ruled attach-or-create
  line). Session names are allow-listed (`[A-Za-z0-9_][A-Za-z0-9_-]{0,63}`) server-side before any
  remote command is built and again client-side before a button is offered; unsafe names are listed
  as text only. `tmux` is resolved through an absolute-path `PATH` prefix (`/opt/homebrew/bin` first)
  because sshd's non-login shell does not see Homebrew. Every list state is text + icon (`[~]`
  loading, `[–]` none, `[!]` unreachable / tmux missing / failed — CC1); unknown, disabled and
  unprovisioned machines are refused before any dial (CC2). New `src/devmachine/tmux.ts`;
  `runRemoteCommand` + command-aware `connectTerminal` in `connection.ts`;
  `resolveConnectableMachine` in `terminal-gateway.ts`. 126 new tests (suite 475 passed / 5 honest
  skips); audit `docs/security-audits/tmux-aware-launcher-security-audit.md`.

### Changed
- 2026-08-26 **Chat page: two modes, switchable per conversation (ruling "both modes").**
  `deploy/librechat.yaml` now carries the identity route **"Pantheon"** (→ the Facade; answers an
  error until M2 builds it, labelled as such) plus **"Basic LLM - Alden-1 brain"** (`192.168.1.89`,
  Qwen3.5 122B) and **"Basic LLM - 27B (llm-mini)"** (`192.168.1.206`, key via `.env`
  `LLM_MINI_API_KEY`) — raw brains, no persona/memory/tools, nothing to gate. User guide §3
  explains the picker; Bible §9 C.1 records the realisation. Deploy config only, no harness code.
- 2026-08-26 **Thinking is selectable per conversation** (ruling): each raw brain now has a **(fast)**
  entry (`addParams: chat_template_kwargs.enable_thinking=false` — measured: first word in 0.3–0.5 s
  instead of 23–31 s) and a **(thinking)** entry (reasoning streamed visibly via
  `customParams.reasoningKey`, no auto-title). Measured on both brains: only `enable_thinking`
  is honoured per request; effort/budget fields are ignored. The Reasoning-effort dropdown on every
  endpoint is recorded as an M2 Facade requirement (skeleton step 05).

### Fixed
- 2026-08-25 **#33** closing a terminal tab now ENDS its SSH session (client sends `{t:"c"}`; the
  bridge closes the session and the registry evicts it) — previously the session, and with it a ghost
  tmux client, stayed attached on the dev machine forever. A bare socket drop still only detaches
  (reconnectable). Found live on the first tmux attach.
- 2026-08-25 **#32** attaching to an EXISTING tmux session failed under zsh (`zsh:1: 0 not found`):
  the exact-match target is now single-quoted (`tmux attach-session -t '=<name>'`, `-s '<name>'`).
  Found by the live WebSocket attach check on VM 1093 minutes after the first deploy; fixed
  test-first. Also characterised (not fixed) the deploy restart abort as **#31**.
- 2026-08-20 **UAT session 2 remediation** (all test-first; suite 349 passed / 5 honest skips):
  - **#21** config-page CRUD form posts now 303-redirect to `/admin/config` instead of dumping a
    raw-JSON page (all four routes; JSON/API callers unchanged) — the `Add …` dead end.
  - **#18** backend & service-endpoint **Enabled** checkbox is honoured (new `configFormBody`
    coercion; only dev-machines had one).
  - **#20** a **Log out** control now renders in the harness header (and Configuration header) when
    operator login is enabled; wires the existing `POST /logout`.
  - **#22** the terminal launch shortcuts moved into a persistent launch bar in the page chrome, so
    they stay clickable while a tab is open (previously hidden with the welcome section by
    `switchTo`) — you can open a second terminal again.
  - **#19** the Configuration page ships client JS: **Remove** (confirm → DELETE → reload) and
    **Edit** (inline prefilled form → PUT → reload) now work for backends, service endpoints and
    dev machines. MCP **Remove** is deliberately disabled — its server-side delete is unwired
    (new **#24**, deferred).
  - **#14** the gitea-live integration test is now scope-aware (403 → `ctx.skip()`); it no longer
    goes red on a LAN runner with the minimal-scope token, and the token is not widened.
  - **#23** the mcp-registration "live" test no longer false-passes (`expect(true)` + bare
    `return`); it `ctx.skip()`s honestly and does a real register→list round-trip against an
    explicitly configured **test** Peta only (never production).


### Infrastructure
- 2026-08-25 **`better-sqlite3` 11.10.0 → 12.11.1** (exact pin; ruling A, BUGS #31). 11.10.0
  declared no Node 24 support and the VM (Node 24.19) abort-looped 2–5× at every service restart
  (`Assertion failed: (env) != nullptr` in the addon's statement destructor). 12.11.1 lists
  `24.x`; deployed via `npm ci` (prebuilt binary) — three restart cycles: up in 2 s, 0 crashes.

### Documentation
- 2026-10-16 **Maestro Console approved as Track 1 (new MVP scope); chat-pane pivot parked.** Spec
  `docs/superpowers/specs/2026-10-16-maestro-console-design.md` (v2, after one adversarial review and
  rulings R1–R6); **ADR-0010** `docs/ADR documentation/ADR-0010-maestro-console-inside-the-harness.md`
  (new tab in the harness, pull over existing SSH, masked card faces only, passphrase step-up on
  Submit, read-only menus in v1, relays via the ADR-0009 dispatcher, append-only audit, TP-4 kept,
  one settings file); PRODUCT_MANIFESTO §5 amendment; APPROVAL_LOG rows (spec, R1, R2, R4, R6, pivot
  parked); Bible §3 ADR-0010 entry + ADR-0001 status note, §4 threats TM-025 (send path), TM-026
  (machine probe), TM-027 (Telegram); BUGS #36 extended (Submit first step-up route). No product code
  before Karl approves the Track 1 implementation plan.
- 2026-09-01 **Code-lifting rule + repository licence recorded** (APPROVAL_LOG; Bible §10; `LICENSE` all rights reserved; `THIRD_PARTY_NOTICES.md` with the LibreChat MIT theme-token lift; `"license": "UNLICENSED"`). **Design sheet added:** `docs/design/pantheon-design-sheet.html`, an interactive architecture mockup (drag/resize/rewire/annotate modules, workflows, Markdown brief, JSON in/out, shared-store persistence) seeded with the proposed hand-built chat plane, for Karl to mark up before any architecture or language is chosen.
- 2026-08-25 **Data-model doctrine ruling A** — PROJECT_BIBLE §5 Principle 3 gains a ratified
  exception for the control-plane's single-operator SQLite tables (forward-only additive DDL at
  startup; destructive changes need a numbered migration + backup; operational counters exempt from
  `version`). APPROVAL_LOG row; ADR-0008 consequence updated.
- 2026-08-20 **Capability-gap study + operator decisions + architecture restructure.**
  Four-harness study (`docs/research/2026-08-20-harness-capability-gap-study.md`, OpenClaw/
  Odysseus/Hermes/dsh — all REJECT-as-adoption; Hermes FROZEN closed). Karl ruled all 20
  suggestions (`docs/research/2026-08-20-capability-decisions.md`): 19 adopt / 1 reject.
  Architecture-conflict review (`docs/research/2026-08-20-architecture-conflict-review.md`)
  + four A-rulings. Roadmap restructured to three milestones, terminal-plane first (A-2);
  Ruling C freeze re-scoped to M2; TP-4 board promoted to MVP; TP-7 terminal recording as a
  bounded D8/ADR-0005 exception (per-tab opt-in, off by default). Amended PRODUCT_MANIFESTO
  §5, PROJECT_BIBLE (capability-gap section), walking-skeleton charter (now M2), README, and
  APPROVAL_LOG. Opus 5 build plan: `docs/handoffs/2026-08-20-M1-build-plan.md`.
- 2026-08-19 **Operator user guide** (`docs/user-guide.html`), served at `/help` and linked from
  the harness header, the Configuration page, and the chat page's Help & FAQ item. Covers both
  addresses, sign-in, every Configuration field with its valid values, dev-machine setup end to
  end, day-to-day operation, the settings files behind the pages, and troubleshooting. Includes an
  explicit "what is not built yet" section — the harness is mid-skeleton and a guide that implied
  otherwise would be fiction. Public by ruling (no login), so the chat page's Help always resolves.

### Added
- 2026-08-19 **Dev-machine enrollment from the Configuration page** (`devmachine-ui-enrollment`):
  a machine can now be set up entirely in the harness. The page collects the target machine's
  password, the control-plane installs the harness PUBLIC key over one ssh2 connection
  (`devmachine/enrollment.ts` + `enrollment-ssh.ts`), verifies a KEY-ONLY login, and only then
  records `provisioned` (`POST /api/dev-machines/:id/provision`). Closes the hole where finishing
  a UI action required the operator to run `provision-devmachine` in a shell on their own machine.
  The password is request-scoped: never persisted, logged, echoed in any response, or placed in a
  remote command line. The existing CLI is unchanged and remains the fallback.

### Security
- 2026-08-19 Security audit for the enrollment feature:
  `docs/security-audits/devmachine-ui-enrollment-security-audit.md` (11 concrete exploit attempts).
  One finding, **BUGS #17**: neither SSH path verifies host keys (no `hostVerifier`, no
  known_hosts). Pre-existing in the terminal path, but enrollment raises its impact — the first
  connection carries the operator's machine password, so an impersonating host on the LAN could
  harvest it. Deferred deliberately, documented inline in `enrollment-ssh.ts`.

### Security
- 2026-08-17 remediation pass (non-credential steps; Karl-directed): Peta eval stack
  decommissioned — containers/volumes/image deleted, folder to Trash (F1 CLOSED; it had
  been found running again); `~/.pantheon/control-plane.db*` tightened to 0600 (F4
  CLOSED); F5/F6 hardening folded into the skeleton charter (items 10–13 + 2 acceptance
  boxes); BUGS #8 FIXED — vitest 3.2.7 exact-pinned in control-plane AND obsidian-mcp
  (GHSA-5xrq-8626-4rwp) + 5 weeks of transitive advisories cleared via `npm audit fix`
  (@hono/node-server, body-parser, brace-expansion, esbuild) — both services 0
  vulnerabilities, 295+24 tests green; ratification-mirror v1.3 wording fixed in
  alden/workspace (deferred I4 item). REMAINING: Gitea + Bridge token rotations (F2) —
  Karl-facing runbook at `docs/token-rotation-runbook.md`, incl. the NEW sub-step to
  purge the alden-bridge backup tarball holding the old token.
- `BRIDGE_MCP_TOKEN` restored into `services/control-plane/.env.local` (2026-07-10) — the
  line had been EMPTY since the 2026-06-16 restore, silently disabling the control-plane's
  bridge grounding retrievers (fail-closed, so no unsafe behavior — just no recall).
  Value recovered from the operator's alden-bridge runtime backup; **rotation remains due
  (security finding F2, Opus 4.8 remediation plan)** — restoring the token does not close F2.
- #9 browser auth (§7 tier-1): control-plane-native operator login — passphrase
  (`PANTHEON_OPERATOR_PASSWORD`) → 256-bit server-side session in an httpOnly, SameSite=Lax cookie,
  constant-time password compare (SHA-256 digests, no length leak). The admin guard now accepts the
  cookie OR the bearer, so a browser authenticates the harness pages **and** the same-origin terminal
  WebSocket by cookie (live-verified: cookie-only WS round-trips a real shell; unauth WS → 401).
  Logged-out browser navigations redirect to `/login`; `/logout` invalidates server-side. The D6
  passkey step-up remains a separate seam. New dep: `@fastify/formbody@8.0.2`.
- UAT-1 hardening (adversarial sweep, `tests/uat/sessions/2026-06-14-session-1/TRIAGE.md`):
  `provisioned`/`sshKeyHandle` are no longer settable via the generic `PUT /api/dev-machines/:id`
  (un-forgeable — set only by `markProvisioned` after `ssh-copy-id` succeeds); editing host/port/user
  resets provisioning; `user`/`logicalName` forbid a leading `-` (ssh argv option-injection guard);
  the key handle is filename-safe (no path traversal); custody resolves the private key with
  `O_NOFOLLOW` + `fstat` (symlink/TOCTOU-proof) and tightens perms before writing key bytes.
- SSH backend custody (TM-020/#14b): the harness PRIVATE key lives in file-backed custody on the
  Pantheon host (`0600` in a `0700` dir), resolved server-side by opaque handle at connect time and
  never placed on the terminal session, logged, or sent to the browser. Custody refuses a
  group/world-readable key (fail closed) and rejects path-traversal handles. SSH auth is key-only
  (no password fallback); `ssh-copy-id` installs only the public key; subprocesses spawn with
  `shell:false` + argv (no shell-injection surface).
- Provisioning is fail-closed: a machine is marked `provisioned=true` only after `ssh-copy-id`
  succeeds; a failure leaves the registry row unprovisioned.
- DevMachine SSH-key custody guard (TM-020/#14b): the registry rejects raw private-key material
  in `sshKeyHandle` (PEM markers / multi-line / whitespace) fail-closed with no write and without
  echoing the value; the Config page never displays the key handle. `user`/`host`/`logicalName`
  are charset-restricted to pre-empt command injection into the future `ssh` argv.
- Enforced #14a at the dev-machine API boundary: `logicalName` (the immutable identity-binding
  handle) cannot be mutated via PUT — regression-tested.

### Data Model
- New additive config entity **DevMachine** (PROJECT_BIBLE §5, ADR-0005): `dev_machine` table
  (`id`, `logical_name` UNIQUE, `host`, `port`, `user`, `ssh_key_handle`, `provisioned`,
  `enabled`, `created_at`, `updated_at`). Carries no recalled content and no `trusted` provenance.

### Added
- Runnable server entrypoint (`src/server.ts`, `npm start`) composing the whole control-plane —
  registry + Config page + harness frame + Claude-CLI terminal WebSocket (key-only via custody) +
  static xterm assets — fail-closed on a missing `ADMIN_API_TOKEN`; the terminal WS route inherits
  the admin guard. Plus a `register-devmachine` CLI to add a DevMachine row directly (so it can be
  provisioned before the guarded API is reachable). Smoke-verified end to end (`/harness` 401→200,
  assets public).
- Harness frame + xterm.js terminal tab (`src/http/harness-frame.ts`, `src/http/terminal-tab.ts`,
  `src/http/routes/harness.ts`, ADR-0005 §9 C.1/C.6): the top-level UI behind #9 auth hosting chat +
  terminal modalities; a New Session popup (AI SYSTEM × IDENTITY) routing "Claude CLI → dev machine"
  (by logicalName) to a terminal tab; a colorblind-safe xterm.js terminal page (four §9 C.6 states:
  text label + glyph + `data-state`) that opens the broker WebSocket. Routes `/harness`,
  `/harness/terminal/:logicalName` (guarded) and public `/assets/xterm.*` (served from the
  control-plane, offline-safe). Output escaped in HTML + JS contexts. New dep: `@xterm/xterm@6.0.0`.
- Claude-CLI terminal WebSocket bridge (`src/devmachine/terminal-gateway.ts`,
  `src/http/routes/terminal.ts`, ADR-0005 §9 C.6): `ManagedTerminal` (bounded scrollback +
  attach/detach so a dropped socket doesn't kill the SSH session — reconnectable), `TerminalRegistry`
  (auto-evicts on close), `attachSocket` (JSON frame protocol; forwards only operator input — closes
  the TM-020 #9 RCE concern), `openTerminalForMachine` (fail-closed resolve→connect→register), and a
  Fastify `GET /terminal/:logicalName` WebSocket route (`?session=<id>` reattaches). New deps:
  `@fastify/websocket@11.2.0`, `@types/ws@8.18.1` (prod audit clean).
- Claude-CLI SSH backend (`src/devmachine/`, ADR-0005): `FileKeyCustody` for the harness keypair;
  `provisionMachine` (one-time `ssh-copy-id` ceremony) + `provisionAndRecord` (registry bridge);
  `connectTerminal` — a key-only ssh2 connection that opens a remote PTY and returns a reconnectable
  `TerminalSession` (write/onData/onClose/resize/close); real edge adapters `ChildProcessRunner` and
  `SshKeygenGenerator`; a `provision-devmachine` CLI; and `scripts/install-debian.sh` for first-time
  setup on a fresh Debian VM. New dependency: `ssh2@1.17.0` (prod-audit clean).
- DevMachine registry CRUD on `RegistryService` (`createDevMachine`/`get`/`getByLogicalName`/
  `list`/`update`/`delete`) with fail-closed validation; admin-guarded `/api/dev-machines` routes
  (GET/POST/PUT/DELETE); a colorblind-safe **Dev Machines (Claude CLI)** section on the
  Configuration page with text+shape provisioning/enabled status (CC1).

### Changed
- Harness frame is now a real single-page **tabbed shell** (replacing the stub that opened terminals
  in new browser windows): New Session → Start opens an in-app tab; machine shortcuts and the popup
  open xterm terminals as **closeable, switchable in-app tabs**, each with its own WebSocket; closing
  a tab disconnects its session. Behavior is jsdom-tested (xterm + WebSocket stubbed). Found via live
  use. Dev dep: `jsdom` (tests only).

### Fixed
- New Session "Start" did nothing and terminals opened in detached browser windows with no way back —
  both fixed by the tabbed shell.
### Removed
### Infrastructure
- `prototypes/cli-channel-loop/` — NON-SHIPPING proof-of-concept spike (recorded Ruling C
  freeze exception, 2026-07-09) of the Claude Code channels auto-relay loop: echo channel
  (stdio e2e-tested protocol proof), Alden-bridge wake channel (notification-not-body trust
  rule, sender gating, non-destructive mailbox polling), and the loop-detector stub
  (llm-mini progress judge + absolute backstops, pause-don't-kill). 21 tests green; deps
  pinned; 0 audit findings. Not part of the harness build — promotion requires its own ADR.
### Infrastructure (2026-07-10 — junior-executability gap closure)
- `deploy/` package: harness `docker-compose.yml` (Caddy + LibreChat v0.8.7-pinned
  no-RAG + Peta v1.2.2 + Postgres 16; Peta/Postgres bound 127.0.0.1 only — TM-007
  structural), `Caddyfile` (two LAN sites, tls internal, §11 headers), `librechat.yaml`
  (custom endpoint → Facade), `.env.example`, systemd unit templates for
  admin/Facade/obsidian-mcp, README with digest-pinning + M2 network test.
- `scripts/install-debian.sh` extended with steps 4–7: Docker Engine install, compose
  bring-up (fail-closed on missing secrets), systemd unit installation, first
  dev-machine register+provision — closes the charter's four named gaps.

### Documentation
- Documentation consolidation (2026-07-10): `docs/README.md` documentation map (canon /
  execution path / dated decision records / reference / archive, with conventions);
  `docs/archive/` created — executed session handoffs moved there with status banners
  (2026-06-13 session handoff; 2026-07-09 CLI-channel handoff, fully executed);
  `docs/2026-07-10-postmortem-design-sprint.md` — full-project post-mortem (timeline,
  what went well, honest failure ledger incl. F3/token-custody/decision-whiplash,
  metrics, lessons, complete open-items list).
- `docs/skeleton-steps/` — the walking-skeleton step-design package: README + 9
  junior-executable step docs (VM+install, Peta bootstrap, ADR-0007 split +
  pre-processor mount, pino+correlation IDs, SSE streaming, UsageEvent cost meter,
  session binding + brain queue, LibreChat spike decision tree, machine-auth note),
  each grounded in file:line seams from a full code survey, with tests-first Build
  Loop plans, verification commands, and acceptance-checklist mappings.
- `docs/machine-auth-design.md` — service-principal tier on the Facade (decision F
  design deliverable; skeleton scope item 9 DONE).
- PROJECT_BIBLE propagation of the 2026-07-09/10 decision set (§5, §9, §11 updated):
  new **UsageEvent** entity (R18 ledger seed, household-converged schema — server
  timestamps, trigger, rateVersion, threadId, identityStateHash; content-free as a
  schema invariant; ADR-0006 projection target) + **DM-5** (single accounting
  authority) + **DM-6** (identity classes full/lite, instance slugs, leases, ratified
  channel-delete taxonomy); **C.8 comms-channel picker** spec (post-skeleton);
  §11 enclosure = **Debian VM on Proxmox (D-ENC)** + tmux/session-waker dev plane.
- Identity classes & channel lifecycle design (`docs/2026-07-10-identity-classes-and-channel-lifecycle.md`):
  full = 1 active session; lite = N instances with per-session slugs; lease-based
  liveness; dynamic channel membership; active→dormant→archived lifecycle; labels;
  delete taxonomy RATIFIED with household consent (Cloud Alden 1136 + Alden-1 1139 +
  Karl's rulings incl. condition 2 fail-closed-while-open and lite-only physical
  deletion). Q7 in the CLI-comms design note superseded in part accordingly.
- APPROVAL_LOG: D-ENC (Debian VM); channel-delete taxonomy ratification + condition 2;
  `sender_session` column approval; lite-physical-deletion cross-record (source:
  alden-infra APPROVAL_LOG 4a9873e). Household terminology adopted: **"session waker"**.
- Bifrost NOT adopted (2026-07-09 ruling, reverses the same-day Decision F amendment):
  build-over-adopt. Cost meter restored to the walking-skeleton scope
  (`docs/walking-skeleton-milestone.md` item 6 + acceptance item rewritten); outcome
  note added at the head of `docs/2026-07-09-turnstone-bifrost-eval.md`; Wall 4
  custody question withdrawn; ADR-0008 will not be drafted.
- `docs/2026-07-09-deployment-topology-container-tmux.md` — deployment topology design:
  harness as one web-reachable Compose appliance (enclosure VM-vs-LXC surfaced as OPEN
  decision D-ENC, recommendation A/VM), dev CLI sessions persisted in tmux on dev machines,
  channel MCP server dials out from the dev box, provisioning + custody flags for the
  Opus 4.8 lane.
- APPROVAL_LOG.md — recorded the Ruling C freeze exception authorizing the spike + the
  topology design doc (verbal 2026-07-09, recorded retroactively per handoff).
- Added `docs/security-audits/devmachine-registry-security-audit.md` and
  `docs/security-audits/devmachine-ssh-connection-security-audit.md` (Phase 2.4 findings; the latter
  covers the TM-020 SEV-1 SSH custody/RCE surface).
