# Security Audit: projects in the AI_Users layout — create, adopt, list (identity slice 1)

Feature 17, the first slice of the identity design (`docs/superpowers/specs/2026-12-19-identities-projects-profiles-design.md`,
ADR-0012): Pantheon lists, creates and adopts projects in `AI_Users/<user>/Claude/<project>` on a dev machine, keeps a
record of each, writes a generated `Projects.md`, and starts sessions in those folders. Plan
`docs/superpowers/plans/2026-12-22-identity-slice-1-projects.md` with the builder calls P1 to P9, which Karl left as
written (X1, 2026-12-22).

Base commit `95cfe26`. Changed under `services/control-plane/`: new `src/console/profile.ts`,
`src/console/project-card.ts`, `src/console/project-command.ts`, `src/console/project-directory.ts`,
`src/http/routes/console-projects.ts`; changed `src/console/settings.ts`, `src/console/store.ts`,
`src/devmachine/connection.ts` (two comments), `src/http/app.ts`, `src/http/auth/operator-auth.ts`,
`src/http/console-page.ts`, `src/http/routes/console-sessions.ts`, `src/http/routes/console.ts`, `src/server.ts`;
five new and six changed test files.

## Headline

**Verdict: SHIP, with the residuals below.** One review by a fresh top-tier reviewer (Fable, max effort, read-only on
the checkout; its own mirror and temp folders for experiments) found no Critical finding, five Important and nine
Minor. It could not make any of the four remote scripts run a wrong command or leave the configured root: every
injection, containment and link attempt failed (listed under "What the reviewer could not break"). The defects were in
the life of a project record, in what reached the generated `Projects.md`, and in one test that could not fail. Eleven
findings are fixed, each with a test that failed first or a mutation that now fails; the rest are residuals.

## What the feature can and cannot do

- It adds three routes behind the operator guard: a list (reads), and Create and Adopt, which sit behind the passphrase
  window exactly as New Session does. A cross-site POST is refused by the application rule before the handler runs.
- On a dev machine it runs four commands, each minted by one allow-listing builder: a scan that only reads; a create
  script (`mkdir`, one file, `git init`, `git add Project.md`, one commit); an adopt script (`mkdir` for missing layout
  folders, one file, no git); a write of `Projects.md` (one temporary file, one rename). No `rm`, no `cp`, no `chmod`.
- It writes only inside the configured `aiUsersRoot`: never into a project's `CLAUDE.md`, its `.claude/` folder or the
  account's home configuration. An existing folder is changed only by Adopt, after the operator confirms in the page.
- It adds one table, `console_project`, and one nullable column, `console_submit_log.owner`. Nothing is deleted from
  the audit table (its append-only triggers are unchanged).
- It starts no session by itself: creating a project does not start one (call P9).

## The six checks of the plan

| Check | Result | Evidence |
|---|---|---|
| Every interpolation in the four scripts | Each value passes its allow-list before any command text exists and is then single-quoted; the card and the directory text travel only as canonical base64 inside a quoted heredoc. | Unit tests `each value is only ever single-quoted …` with the helper that removes every quoted run first; all 33 exec cases run the minted commands through `/bin/sh` under a root named `AI Users $HOME;\`id\`&(x)\|*?[a]~ "q" \ é <>!{}=%`. The reviewer ran the same root under `/bin/dash`, script body and per-folder shell both: 29 of 29 passed. |
| Containment of every reported path | A scanned folder is listed only when its path is exactly `<base>/<its own name>` and the console mask leaves it unchanged; anything else is counted and never shown. Request paths are resolved lexically and must be exactly one level below the base. | `readMachineProjects` tests (`a reported folder that is not exactly <base>/<name> is never listed …`); route tests for `refused_root` and `refused_name`; reviewer: `..`, the base itself, a sibling, a relative path and two levels down were refused on create, adopt and session start. |
| The base64 paths | Canonical base64 only, bounded (card 4096 bytes, directory text 49,152 bytes); a dry-run decode is checked before the pipeline that writes. | `assertB64` tests; exec `a text of the full 48 KiB arrives whole …` writes exactly 49,152 bytes. |
| What reaches logs and error bodies | Log lines carry the machine, the action, the outcome, a first-party reason and hashes — never a project's name or a path. A script detail outside the module's literals is withheld by the parser. A 500 has a fixed body. | Route tests `a detail the script should never send is withheld …`, `no log line holds a project's name or a path`; reviewer's own probe agreed. |
| The pending-record flow under failure | The record is written `pending` before the dial; a reported failure removes it, an unconfirmed outcome keeps it, the next listing turns it `ready` when the folder shows its card, and a `pending` record older than five minutes without its card is removed. A `ready` record is never removed by a listing. | Store and route tests; Review Focus 3 and 4 tests (two requests for one name; a machine that drops out after the script was sent). |
| `Projects.md` as a channel between projects (TM-030) | **A defect was found and fixed (R1-3).** A ready row is now written from Pantheon's record; the one thing a card contributes is its purpose line. | See Fixes and residual R-B. |

## Fixes

| Finding | What was wrong | Fix | Evidence |
|---|---|---|---|
| R1-1 (Important) | A `ready` record could never be left. A project whose `Project.md` went missing from the working tree (untracked after an adoption, so a branch switch or a clean-up removes it) was offered Adopt, which then answered 409. A name whose folder was removed or renamed by hand stayed taken while the page said a project of that name "exists". | Adopt on a folder that already has a `ready` record of this owner writes the card again for that record — same Project ID, same creation time; result row reason `card_restored`. A name only a record holds answers `place: "record"`, and the page says that a record holds it. | Route tests `7 failed \| 181 passed (188)` before, `188 passed` after. |
| R1-2 (Important) | The "only single-quoted" assertion also passed a bare path between two quoted tokens, and no exec case used a root with a space: a path that lost its quotes failed nothing. | The helper removes every quoted run and then requires the value to be gone; every exec case runs under the root shown above. | The reviewer's mutation (`[ -d ${root} ]`) passed 615 of 615 before; now `Tests 8 failed \| 3 passed \| 121 skipped (132)`; restored, `132 passed`. |
| R1-3 (Important, TM-030) | `Projects.md` took a project's AI system, identity columns and creation time from its card, which every session in the project can rewrite; the purpose line admitted characters a reader cannot see. | Those columns come from the record (identities read "none yet" / "none" until slice 3 stores them). The purpose line refuses format characters (`\p{Cf}`: zero-width, tags, byte-order mark, directional marks) and U+2028 / U+2029. | `a ready project's row takes … from Pantheon's record [R1-3]` and nine new purpose cases, each failing first. |
| R1-4 (Important) | The write script replaced whatever was named `Projects.md` at every sign-in. | A link of that name, or a non-empty file that does not begin with `<!-- Generated by Pantheon`, is left as it is; the script reports `foreign file`, the refresh ends `blocked` with a warn line, and the page says so. An empty file is replaced. | Exec cases `a Projects.md that Pantheon did not write is left as it is …`, `… is a link is not Pantheon's either …`, each failing first. |
| R1-5 (Important) | After `git init failed` the answer said "adopt it from the list", but the card had been written, so Adopt was refused and the folder was stuck. | The script makes the repository before it writes the card: every failure after the folder was made leaves a folder without a card. | Exec case with a global git configuration git cannot read: `failed:git init failed`, no `Project.md`, then `adopted`. |
| R1-6 (Minor) | "Last session" read `never` once a project's last session was older than the machine's newest 500 session rows. | One grouped query without the cap (`lastSessionByFolder`). | Store and directory tests with 501 newer rows. |
| R1-7 (re-graded Important) | The dialog opened with the keyboard in the old form, so a typed name and Enter made a folder under the old root. | The keyboard starts on the dialog and goes once to the form the machine can use; a machine without an old root says so under the old heading and that form is off. | Eight page tests; three pinned by mutations. |
| R1-8 (Minor) | Folders the list leaves out were never mentioned. | One line with the count. | Page test. |
| R1-9 (Minor) | A refresh asked for while one ran joined it and answered `written` for a scan made before the caller's project existed. | Such a call waits for one further run, shared; runs for one machine never overlap. | Three directory tests; the overlap test failed (`expected 3 to be 1`) against the first version of this fix. |
| R1-11 (Minor) | With `GIT_AUTHOR_*` / `GIT_COMMITTER_*` exported by the account, the first commit was not Pantheon's (call P5). | The six variables are unset before git runs. | Exec case, failing first. |
| R1-14 (Minor) | A test named "the full 48 KiB" wrote 45,500 bytes. | It writes 49,152 bytes and asserts the count. | Exec case. |

## What the reviewer could not break

Quoted from its report ("Refutations that failed"), not re-run here except where a test of this change covers it:
shell quoting and injection (the hostile root, under `/bin/sh` and `/bin/dash`); quote pairing of the four minted
commands (`values outside single quotes: []`); the heredoc and the records (a folder name with a line break and an
embedded sentinel forges no record); containment; links (a linked `Project.md` is never read; a link in the temporary
file's place is not written through); the 48 KiB bound (`command 66753 bytes -> {"outcome":"written"}, file 49152
bytes`); the plan's five Review Focus items, each with a test that fails when its rule is removed; machine text
(withheld from body, row and log); the guards (401, cross-site and same-site 403, 415 for a form body,
`step_up_cookie_only` for the bearer, no HEAD); the old new-session flow (its tests unchanged and green); the store (a
database with the earlier schema gains the table and the column and keeps its rows; the append-only triggers hold); the
page (markup in a machine-reported name stays text; no `innerHTML` write).

## Threat rows

- **TM-020** (remote-command surface): four more commands on the same custody path, each from one builder behind
  `mintScript`. No new credential path; nothing is typed into a PTY.
- **TM-034** (start values and what a machine reports): the slice-1 controls are built and tested — allow-lists before
  any command text; new names limited to letters, digits, `_` and `-`; the list rebuilt by scanning while the record
  is never overwritten by a scan; everything a machine reports shown as text; writes only inside the `AI_Users` root;
  an existing folder changed only by Adopt. The conversation-ID control of this row belongs to slice 4.
- **TM-030** (text read as instructions): slice 1 adds one channel, the generated `Projects.md`. After R1-3 its only
  project-written text is the purpose line (residual R-B). The row stays provisional: profiles and memories are later
  slices.

## Verification

- Full suite after the fixes: `Test Files 86 passed | 1 skipped (87)`, `Tests 2155 passed | 5 skipped | 1 todo
  (2161)`, exit 0. `npm run lint` exit 0. `npm run build` exit 0.
- The 49 tests that verify the fixes, run by name: `Tests 49 passed | 2112 skipped (2161)`, exit 0.
- Mutation checks during the build (one per test group, 28 in all across Tasks 1 to 7) and six more for the fix pass;
  every one failed the named test and was restored (`restored: file and tree as before`).
- `semgrep scan --config auto` (1.190.0) on the 14 changed source files: `Ran 210 rules on 14 files: 1 finding.` The
  finding, `detect-insecure-websocket` at `src/http/console-page.ts:1514`, is the terminal's WebSocket URL, which is
  `wss://` whenever the page is served over https; the same line is at 1504 in the base commit. Not from this change.
- `gitleaks dir src` (8.30.1): `no leaks found`. `gitleaks dir test`: `leaks found: 4`, in
  `test/peta-crypto.test.ts` (2), `test/devmachine-connection-pool.test.ts` and `test/devmachine-registry.test.ts`,
  none of which this change touches; the count was the same on the base commit's test folder.
- Not run: the four commands over real SSH against sshd (the write command is about 66 KiB at the bound); GNU userland
  (CI runs the exec cases on Linux after the push); a machine without `git` or `base64` with a real shell; the dialog
  in a browser (the page tests are jsdom); VM 1093 (build `020f034` until the deploy). The reviewer did not re-run
  semgrep.

## Residuals (recorded, not fixed)

| Id | Residual | Why it is left |
|---|---|---|
| R-A (R1-1) | Pantheon keeps the record of a project whose folder was removed or renamed outside Pantheon, so the name stays taken. The project comes back by making the folder again under its name and adopting it. Freeing the name for good needs the record removed, which is not a page action; the name hint in the form cannot see such a record. | A record must not vanish because a listing was empty: a disk that is not mounted lists as empty. A "forget this project" action with its own confirmation is proposed to Karl for the backlog. |
| R-B (R1-3, TM-030) | The purpose line: up to 160 characters of free text that any session in a project can write and that other sessions read in `Projects.md`. Markup and links are not stripped. | The one field the design gives a project to describe itself; single line, bounded, nothing invisible. |
| R-C (R1-10) | If `<root>/Claude` is a symbolic link, Create works through it and the list shows nothing. | Needs the base folder replaced by a link by hand. Follow-up: treat a linked base as "not a folder". |
| R-D (R1-12) | Audit rows of Create and Adopt carry machine, owner, outcome and reason, not the Project ID; a refused or failed request leaves no trace of the name asked for. | The plan gives the rows `owner` only and keeps names out of logs; rows and records match by time, machine and owner. A column is slice 2's to add. |
| R-E (R1-13a) | A scan output cut at 2 MiB reads as a complete list. | About 700 projects with full cards on one machine. Follow-up: a closing record. |
| R-F (R1-13b) | Create runs its decode dry run after the folders exist. | A failing decoder leaves a folder that lists as "not set up"; Adopt would fail the same way before changing anything. |
| R-G (R1-13c) | A listing between a script's success and a reported failure leaves a `ready` record beside a `failed` answer. | After R1-5 nothing in the create script reports a failure once the card is written. |
| R-H | A root that is not there lists as empty, so a mistyped root or an unmounted disk reads as "no projects", and the first Create makes the whole path. | Needed so the first Create on a fresh machine works. The deploy card names each root and it is checked by hand. |
| R-I | A repository that ships its own `Project.md` cannot be set up; a folder that is not set up cannot be started from the page; a formatter that re-spaces the card's head turns a ready project into "card does not match"; a renamed profile, root or machine orphans its records; session rows and session-start audit rows carry no `owner`. | Each is the plan's rule as written. For UAT session 8. |
| R-J (G1) | The `owner` on a record is bookkeeping, not a wall: every signed-in operator session acts as the one profile's user. | One operator, by Karl's ruling G1; the wall is a separate machine account per person, which a later version adds. |
