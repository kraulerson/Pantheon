# Identity slice 1 — projects in the new layout — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** from the console, Karl creates a project in `AI_Users/<system user>/Claude/<project>` with its folders, a
card and a first commit, adopts a folder that is already there, sees both listed, and starts a plain Claude session
in one; a generated `Projects.md` lists them; today's projects root keeps working beside it.

**Architecture:** a `profiles` entry in the console settings file gives, per machine, the user's `AI_Users` root, and
one resolver answers who the user is and which machine account they use. Four allow-listed remote scripts (scan,
create, adopt, write the directory file) are minted in a new module beside `session-command.ts`. Pantheon's record of
each project, with its owner, lives in a new additive SQLite table and is written before the script runs. Three
guarded routes and three sections of the New session dialog expose it; today's flow is untouched.

**Tech Stack:** Node 20, TypeScript 5 (strict), Fastify 5, better-sqlite3, vitest (jsdom for the page), POSIX `sh`
scripts over the existing SSH pool.

**Spec:** `docs/superpowers/specs/2026-12-19-identities-projects-profiles-design.md` (§5, §6.1, §6.2, §7.1, §7.3,
§7.5 last bullet, §8, §9, §10, §14); ADR-0012; Bible §4 TM-020 and TM-034, §5 DM-7, §9 C.9 and C.10. Roadmap:
`docs/superpowers/plans/2026-12-22-identities-roadmap.md`.

All paths below are relative to `services/control-plane/` unless they start with `docs/`, `deploy/`, `scripts/` or a
root file name (`CHANGELOG.md`, `FEATURES.md`, `PROJECT_BIBLE.md`).

## Calls made in this plan (Karl corrects any before the build)

- **P1 — where the root is written.** The new root is `profiles.<user>.machines.<machine>.aiUsersRoot`, an absolute
  path in the settings file. Pantheon does not guess a home folder. The old `machines.<machine>.projectsRoot` stays
  where it is until the migration ends (it also places the shell drawer).
- **P2 — one profile.** The settings file must hold exactly one profile in this version.
- **P3 — reach of the name check.** A new name is compared with the picked machine's new-layout folders, its
  old-root folders and Pantheon's records for it. Other machines are not checked.
- **P4 — record first.** The project's record is written as `pending` before the script runs, so a creation that
  could not be confirmed heals at the next listing instead of leaving a folder Pantheon does not know.
- **P5 — the first commit.** It is made as `Pantheon <pantheon@localhost>` with signing switched off for that one
  commit. The account's own git hooks still run. If the commit fails, the project stands and the page says so.
- **P6 — Adopt is careful.** It never replaces an existing `Project.md`, never runs `git init`, never commits, and
  refuses a symbolic link.
- **P7 — the directory file.** `Projects.md` is rendered on the server from the folders, the cards and Pantheon's
  records, also lists the folders not yet moved from the old root, and is cut at 48 KiB.
- **P8 — moved to slice 3.** Telling a project's repository to ignore `Identity/` waits until identity folders exist.
- **P9 — creating does not start.** A new project appears in the list and is started from there (the mockup's
  order). Today's "Create project" under the old root still makes the folder and starts a session.

## Global Constraints

- Build Loop: `scripts/process-checklist.sh --start-feature "identity-slice-1-projects"` before Task 1 (the helper
  warns that the previous fix loop was not recorded: a warning, not a block). Mark `build_loop:tests_written` and
  `build_loop:tests_verified_failing` after Task 1's RED, `build_loop:implemented` after Task 7,
  `build_loop:security_audit` and `build_loop:documentation_updated` in Task 8, then
  `scripts/test-gate.sh --record-feature "identity-slice-1-projects"` and `build_loop:feature_recorded`. This is
  Feature 17 (the next free number in `FEATURES.md` today), the first of two before UAT session 8. Each step is
  marked with `scripts/process-checklist.sh --complete-step <id>`.
- Commits: as F1 and F2 (ruling A1, 2026-10-16). Tasks 1 to 7 end in a reviewed checkpoint patch under
  `.superpowers/sdd/2026-12-22-identity-slice-1-projects/checkpoints/`; one `feat:` commit lands in Task 8 after
  Karl's approval, unless he rules another cadence when he approves this plan.
- Strict TS (`exactOptionalPropertyTypes` style: spread optionals as `...(x ? { x } : {})`), `npm test`,
  `npm run lint` and `npm run build` clean in `services/control-plane`. Built on `main`, no worktree.
- Every remote command is minted by an allow-listed builder through `mintScript`. Every value passes its allow-list
  before any command text exists and is then single-quoted; text travels only as base64 inside the quoted heredoc;
  a refusal names the rule, never the value (TM-020, TM-034).
- Everything a machine reports is `trusted:false`: a path passes the remote-directory rule and containment, a card
  is read by a strict grammar, and nothing a machine reported reaches a log line, an error body or a thrown error.
  Messages are first-party text.
- Create and Adopt need the passphrase window (`requireElevated`), as New Session does; listing needs the operator
  guard only. An admin-bearer caller is refused `step_up_cookie_only`.
- Audit is append-only: an `attempted` row before any dial, a `result` row after it.
- Pantheon writes on a dev machine only inside the configured `aiUsersRoot`: never into a project's `CLAUDE.md` or
  `.claude/`, never into the account's home configuration. An existing folder is changed only by Adopt, after the
  operator confirms. No secret goes into a folder, a card, the directory file or git.
- Exact names: a new project matches `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`; two names are the same when they are equal
  after lower-casing and removing every space, `_` and `-`; the folders are `Identity`, `Project_Files`, `Artifacts`,
  `Handoff_docs`, `Skills`; the card is `Project.md`; the directory file is `Projects.md`; the AI system folder is
  `Claude`.
- Today's flow is unchanged: `machines.<name>.projectsRoot`, the old list, Create project, the shell drawer. A
  settings file without `profiles` stays valid and shows "no AI_Users root configured".
- Every new control is told apart by text and glyph, never colour alone (CC1), and has its Empty, Loading, Error and
  Success state. The page builds DOM with `createElement` and `textContent` only.
- New routes sit behind the operator guard, answer JSON with `Cache-Control: no-store`, set
  `exposeHeadRoute: false`, and POSTs use `preValidation: shared.jsonOnly`.
- Scripts are POSIX `sh`, BSD and GNU userland. A missing `base64` exits 126 before anything is read or written.

## Review Focus

Inputs the design implies and that would otherwise go untested, each pinned to its task:

1. **A new name that matches a project still in the OLD root** (`game-shelf` while `Game_shelf` waits to be moved):
   nothing is created and the existing project is named. → Task 5.
2. **A `Project.md` that Pantheon did not write** (a clone that already has one): listed as "its card does not match
   Pantheon's record"; Adopt refuses and the file's bytes are unchanged. → Tasks 4 and 5.
3. **Two tabs create the same name at once:** one project, one `name_taken`, no second folder. → Tasks 3 and 5.
4. **The machine drops out after the folder was made and before the answer came back:** "could not confirm", the
   record stays `pending`, and the next listing shows the project as ready without a second creation. → Task 5.
5. **An account whose git set-up stops a commit** (a failing hook; signing required; no user name): the project is
   still created; with the hook the page says the first commit was not made. → Task 4.

---

## File Structure

| Path | Responsibility |
|---|---|
| `src/console/settings.ts` | optional root key `profiles`; `ProfileSettings`; `aiUsersRootFor` |
| `src/console/profile.ts` (new) | `operatorUser`, `machineAccountFor` — the one place that answers who the user is and which machine account they use (G1) |
| `src/console/project-card.ts` (new) | names and their comparison key; the card's text and its strict parser; the directory file's text. Pure functions |
| `src/console/project-command.ts` (new) | the four scripts and their parsers — a `RemoteCommand` mint site |
| `src/console/project-directory.ts` (new) | `readMachineProjects` (scan + records → states) and the `Projects.md` refresher |
| `src/console/store.ts` | table `console_project`; `owner` on `console_submit_log`; four new outcomes |
| `src/http/routes/console-projects.ts` (new) | list, create, adopt |
| `src/http/routes/console-sessions.ts` | `{ folder }` also admits a project under `<aiUsersRoot>/Claude` |
| `src/http/routes/console.ts` | registers the new routes; `ConsoleRoutesDeps.directory` |
| `src/http/auth/operator-auth.ts`, `src/http/app.ts`, `src/server.ts` | `onSignIn` hook; the refresher is built once and wired |
| `src/http/console-page.ts` | three sections in the New session dialog |
| `src/devmachine/connection.ts` | the mint-site comment names `console/project-command.ts` |
| `test/console-profile.test.ts`, `test/console-project-card.test.ts`, `test/console-project-command.test.ts`, `test/console-project-command.exec.test.ts`, `test/console-project-directory.test.ts` | new |
| `test/console-settings.test.ts`, `test/console-store.test.ts`, `test/console-routes.test.ts`, `test/console-page.test.ts`, `test/browser-auth.test.ts`, `test/http-app.test.ts` | extended |
| `docs/security-audits/identity-slice-1-projects-security-audit.md` | Phase 2.4 audit artefact |
| `FEATURES.md` (Feature 17), `CHANGELOG.md`, `PROJECT_BIBLE.md` §4, §5, §9, `docs/user-guide.html`, `deploy/README.md`, `docs/api and interfaces/console-projects.md`, ADR-0012 follow-up | documentation |

---

### Task 1: Settings key `profiles` and the account resolver

**Files:**
- Modify: `src/console/settings.ts`
- Create: `src/console/profile.ts`
- Test: `test/console-settings.test.ts`, `test/console-profile.test.ts`

**Interfaces:**
- Produces (`settings.ts`) — file shape `"profiles": { "<user>": { "machines": { "<logicalName>": { "aiUsersRoot": "/abs" } } } }`:
  - `export interface ProfileMachineSettings { readonly aiUsersRoot: string }`
  - `export interface ProfileSettings { readonly user: string; readonly machines: Readonly<Record<string, ProfileMachineSettings>> }`
  - `ConsoleSettings` gains `readonly profile?: ProfileSettings` (absent when the file has no `profiles` key).
  - `export const PROFILE_USER_RE = /^[a-z][a-z0-9_-]{0,31}$/;` `export const AI_USERS_ROOT_MAX_BYTES = 400;`
  - `export function aiUsersRootFor(settings: ConsoleSettings, logicalName: string): string | undefined` (own entries only).
  - Refusals, entry then rule, never the value: `profiles` "must be a JSON object"; `profiles` "must hold exactly
    one profile in this version" (zero or several keys); `profiles["<key>"]` "key must be a user name (a lowercase
    letter, then lowercase letters, digits, '_' or '-', up to 32)"; an unknown field "is not a known profile
    setting" / "is not a known profile machine setting"; a machine key "key must be a dev-machine logical name";
    `…aiUsersRoot` "must be an absolute path (a string starting with '/')", the `remoteDirProblem` rule, "must be at
    most 400 bytes", and "must not overlap the machine's projectsRoot" when `<aiUsersRoot>/Claude` equals, contains
    or lies inside that machine's `machines.<name>.projectsRoot`.
- Produces (`profile.ts`):
  - `export const AI_SYSTEM_FOLDER = "Claude";`
  - `export interface MachineAccount { readonly user: string; readonly conn: ConnectableMachine; readonly aiUsersRoot: string; readonly projectsBase: string }` — `projectsBase` is `<aiUsersRoot>/Claude`.
  - `export type MachineAccountResult = { readonly ok: true; readonly account: MachineAccount } | { readonly ok: false; readonly status: 400 | 409; readonly body: { readonly error: "unexpected machine name" | "not_connectable" | "no_profile" | "no_ai_users_root"; readonly message?: string } }`
  - `export function operatorUser(settings: ConsoleSettingsResult): string | undefined`
  - `export function machineAccountFor(name: string, deps: { readonly registry: MachineLookup; readonly settings: ConsoleSettingsResult }): MachineAccountResult` — name shape, then `resolveConnectableMachine` (fail closed), then the profile, then the root. Today it returns the machine's registered account. (`MachineLookup` and `ConnectableMachine` are `devmachine/terminal-gateway.ts`'s.)
  - The name shape is the settings module's machine-key rule, exported from `settings.ts` as `MACHINE_KEY_RE` (the same pattern as the routes' `MACHINE_NAME_RE`), so `src/console/` imports nothing from `src/http/`.

- [ ] **Step 1: Write the failing tests.** Settings: a file with `profiles.karl.machines["Mac-Mini"].aiUsersRoot = "/Users/karl/AI_Users/karl"` loads, and `aiUsersRootFor(s, "Mac-Mini")` is that path, `aiUsersRootFor(s, "Linux-Dev")` and `aiUsersRootFor(s, "__proto__")` are `undefined`; two profiles → `{ ok: false, entry: "profiles", message: "profiles must hold exactly one profile in this version" }`; `{}` as `profiles` → the same message; key `Karl` refused; `aiUsersRoot: "relative"`, a root holding `'`, a root holding `#`, a 401-byte root each refused with entry `profiles["karl"].machines["Mac-Mini"].aiUsersRoot`, and no refusal text holds the path; with `machines["Mac-Mini"].projectsRoot = "/Users/karl/AI_Users/karl/Claude/old"` the load is refused "must not overlap the machine's projectsRoot", and so is an `aiUsersRoot` under the projects root; an F2 file without `profiles` loads unchanged with `profile === undefined`. Resolver: `machineAccountFor("Mac-Mini", …)` → `account.user === "karl"`, `projectsBase === "/Users/karl/AI_Users/karl/Claude"`, `conn.target` is the registry's target; a disabled machine → 409 `not_connectable`; no profile → 409 `no_profile`; a machine without a root → 409 `no_ai_users_root`; the name `../x` → 400 `unexpected machine name`; `operatorUser` → `"karl"`, and `undefined` for a refused file.
- [ ] **Step 2: Run** `npx vitest run test/console-settings.test.ts test/console-profile.test.ts` → FAIL (`aiUsersRootFor` is not exported; `profile.ts` does not exist). Mark `build_loop:tests_written` and `build_loop:tests_verified_failing`.
- [ ] **Step 3: Implement** the parse inside `settings.ts`'s `parse` with the existing `refuse` / `keyEntry` helpers, and `profile.ts`.
- [ ] **Step 4: Run** the same command → PASS; `npm run lint` clean.
- [ ] **Step 5: Checkpoint** `task-01.patch`.

---

### Task 2: Names, the project card and the directory text

**Files:**
- Create: `src/console/project-card.ts`
- Test: `test/console-project-card.test.ts`

**Interfaces:**
- Produces:
  - `export const NEW_PROJECT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;`
  - `export const LAYOUT_FOLDERS = ["Identity", "Project_Files", "Artifacts", "Handoff_docs", "Skills"] as const;`
  - `export const PROJECT_CARD_FILE = "Project.md";` `export const PROJECTS_DIRECTORY_FILE = "Projects.md";`
  - `export const CARD_READ_BYTES = 2048;` `export const CARD_MAX_BYTES = 4096;` `export const DIRECTORY_MAX_BYTES = 48 * 1024;` `export const PURPOSE_MAX_CHARS = 160;`
  - `export function projectNameKey(name: string): string` — lower-case, then every space, `_` and `-` removed.
  - `export function assertNewProjectName(v: unknown): string` — a `ProbeError` with the text `invalid project name — expected 1–64 letters, digits, '_' or '-', starting with a letter or digit`.
  - `export interface ProjectCardFields { readonly name: string; readonly projectId: string; readonly aiSystem: string; readonly createdAt: string; readonly primaryIdentity: string | null; readonly subIdentities: readonly string[] }`
  - `export function renderProjectCard(f: ProjectCardFields): string`
  - `export function parseProjectCardHead(text: string): ProjectCardFields | undefined`
  - `export function cardPurposeLine(text: string): string | undefined`
  - `export interface DirectoryEntry { readonly name: string; readonly path: string; readonly aiSystem: string; readonly primaryIdentity: string | null; readonly subIdentities: readonly string[]; readonly createdAt: string | null; readonly lastSessionAt: string | null; readonly purpose: string | null }`
  - `export interface DirectoryInput { readonly generatedAt: string; readonly user: string; readonly machine: string; readonly ready: readonly DirectoryEntry[]; readonly notSetUp: readonly { readonly name: string; readonly path: string }[]; readonly notMoved: readonly { readonly name: string; readonly path: string }[] }`
  - `export function renderProjectsDirectory(input: DirectoryInput): string`
- The card, exactly (LF line ends; `‹…›` are the fields; identities are `none yet` and `none` until slice 3):

  ```
  <!-- pantheon:project v1 · Pantheon writes the lines down to "pantheon:end"; a change made there is overwritten -->
  # ‹name›

  - Project ID: ‹projectId›
  - AI system: ‹aiSystem›
  - Created: ‹createdAt›
  - Primary identity: ‹name or "none yet"›
  - Sub-identities: ‹names joined by ", " or "none"›
  <!-- pantheon:end -->

  ## About this project

  Write what this project is for under this line. Pantheon never changes this part.
  ```

- The head parser accepts exactly this shape within the first `CARD_READ_BYTES` bytes: the first line equal to the marker, the `# ` line holding a name that matches `PROJECT_NAME_RE` (session-command.ts), the five labelled lines in this order, a Project ID that matches the lower-case UUID pattern, an ISO date-time ending in `Z`, identity names matching `^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$`, then the end marker. CR LF is accepted. Anything else → `undefined`.
- `cardPurposeLine`: the first non-empty line after the end marker that does not start with `#` and is not the placeholder sentence; cut to `PURPOSE_MAX_CHARS` code points with a closing `…`; a line holding a control character other than tab → `undefined`.
- The directory file, exactly:

  ```
  <!-- Generated by Pantheon on ‹generatedAt›. Do not edit this file: every change is overwritten. -->
  # Projects of ‹user› on ‹machine›

  | Project | AI system | Primary identity | Sub-identities | Created | Last session | Purpose | Path |
  |---|---|---|---|---|---|---|---|
  | ‹name› | ‹aiSystem› | ‹name or "none yet"› | ‹names or "none"› | ‹createdAt or "—"› | ‹lastSessionAt or "never"› | ‹purpose or "—"› | ‹path› |

  ## Not set up yet

  - ‹name› — ‹path›

  ## Not yet moved into this layout

  - ‹name› — ‹path›
  ```

  With no ready project the table is replaced by the line `No projects yet.`; a heading whose list is empty is left out; inside a table cell `|` is written `\|` and a line break becomes a space; output over `DIRECTORY_MAX_BYTES` is cut at a row boundary and ends with `… and ‹N› more. The full list is on the Console page.`

- [ ] **Step 1: Write the failing tests.** `projectNameKey`: `"Game_shelf"`, `"game-Shelf"` and `"Game Shelf"` all give `"gameshelf"`; `"game.shelf"` gives `"game.shelf"`. `assertNewProjectName`: accepts `"Project-B"`, `"a"` and a 64-character name; refuses `""`, `"my app"`, `"a.b"`, `".x"`, `"-x"`, `"_x"`, `"a/b"`, a 65-character name and `42`, and the message never holds the value. Card: for fixed fields the text equals the block above byte for byte; `parseProjectCardHead(renderProjectCard(f))` deep-equals `f`; the parser returns `undefined` for a hand-written `# My notes`, a marker line that differs by one character, a missing end marker, a Project ID that is not a UUID and a head that ends after byte 2048; CR LF text parses. Purpose: skips blank lines, headings and the placeholder; a 200-character line comes back as 160 code points ending in `…`; a line holding `\x1b` gives `undefined`. Directory: the first line for `generatedAt: "2026-12-22T21:00:00.000Z"`; a purpose `a|b` is written `a\|b`; `null` fields show `none yet`, `none`, `—`, `never`; no entries → `No projects yet.`; empty lists leave their headings out; 400 entries with 160-character purposes stay at or under 49152 bytes and end with the `… and N more` line whose N is right.
- [ ] **Step 2: Run** `npx vitest run test/console-project-card.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement.** Pure string code; reuse `PROJECT_NAME_RE` and `ProbeError` by import.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Checkpoint** `task-02.patch`.

---

### Task 3: Store — the project record and the audit additions

**Files:**
- Modify: `src/console/store.ts`
- Test: `test/console-store.test.ts`

**Interfaces:**
- Produces:
  - Table (in `SCHEMA`, ruling A: additive, `CREATE TABLE IF NOT EXISTS`): `console_project (project_id TEXT PRIMARY KEY, owner TEXT NOT NULL, machine TEXT NOT NULL, ai_system TEXT NOT NULL, name TEXT NOT NULL, name_key TEXT NOT NULL, path TEXT NOT NULL, origin TEXT NOT NULL CHECK (origin IN ('created','adopted')), state TEXT NOT NULL CHECK (state IN ('pending','ready')), version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`; `CREATE UNIQUE INDEX IF NOT EXISTS idx_console_project_name ON console_project (owner, machine, ai_system, name_key)`; `CREATE UNIQUE INDEX IF NOT EXISTS idx_console_project_path ON console_project (machine, path)`.
  - `export type ProjectOrigin = "created" | "adopted";` `export type ProjectState = "pending" | "ready";`
  - `export interface ConsoleProjectRow { readonly projectId: string; readonly owner: string; readonly machine: string; readonly aiSystem: string; readonly name: string; readonly nameKey: string; readonly path: string; readonly origin: ProjectOrigin; readonly state: ProjectState; readonly version: number; readonly createdAt: string; readonly updatedAt: string }`
  - `export class ProjectNameTakenError extends Error` — thrown by `insertPendingProject` when either unique index refuses the row; its message is fixed text.
  - On `SqliteConsoleStore`: `insertPendingProject(p: { readonly projectId: string; readonly owner: string; readonly machine: string; readonly aiSystem: string; readonly name: string; readonly nameKey: string; readonly path: string; readonly origin: ProjectOrigin; readonly at: string }): ConsoleProjectRow`; `markProjectReady(projectId: string, at: string): boolean` (pending → ready, `false` when there is no pending row); `deletePendingProject(projectId: string): boolean` (removes a pending row only); `listProjects(owner: string, machine: string): ConsoleProjectRow[]` (ordered by `name_key`, then `name`).
  - `SubmitLogOutcome` gains `"project_created" | "project_created_uncommitted" | "project_adopted" | "refused_name_taken"` (also in `SUBMIT_LOG_OUTCOMES`); `SubmitLogFields` and `SubmitLogRow` gain `owner` (`readonly owner?: string` / `readonly owner: string | null`), stored in a new column `owner TEXT` added with `ensureColumn("console_submit_log", "owner", "TEXT")`.

- [ ] **Step 1: Write the failing tests.** Insert → a `pending` row with its owner; a second insert for the same owner, machine and AI system whose name differs only by case, `_` or `-` (same `nameKey`) → `ProjectNameTakenError` [Review Focus 3]; the same path on the machine → `ProjectNameTakenError`; the same `nameKey` on another machine → allowed; `markProjectReady` is `true` once and `false` the second time and raises `version`; `deletePendingProject` removes a pending row and returns `false` for a ready one, which stays; `listProjects("karl", "Mac-Mini")` leaves out other owners and machines; a database file written by today's store (create it with the current `SCHEMA`, close, reopen with the new code) gains the table and the `owner` column and keeps its rows; `appendSubmitLog` with `owner: "karl"` and `outcome: "project_created"` reads back with both; an unknown outcome is still a `RangeError`; the existing trigger test (a raw UPDATE or DELETE on `console_submit_log` aborts) stays green.
- [ ] **Step 2: Run** `npx vitest run test/console-store.test.ts` → FAIL (`insertPendingProject` is not a function).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Checkpoint** `task-03.patch`.

---

### Task 4: The four remote scripts and their parsers

**Files:**
- Create: `src/console/project-command.ts`
- Modify: `src/devmachine/connection.ts` (the comment that names every mint site gains `console/project-command.ts`)
- Test: `test/console-project-command.test.ts` (builders and parsers), `test/console-project-command.exec.test.ts` (each minted command run with the local `/bin/sh` in a temporary folder: `execFileSync("/bin/sh", ["-c", command], { env })`; a case is skipped with its reason when `git` or `base64` is missing)

**Interfaces:**
- Consumes: `mintScript`, `BASE64_GUARD`, `ProbeError` (probe-command.ts); `remoteDirProblem` (tmux.ts); `PROJECT_NAME_RE`, `assertProjectName` (session-command.ts); Task 2's constants, `assertNewProjectName`, `parseProjectCardHead`, `cardPurposeLine`; `AI_SYSTEM_FOLDER` (Task 1).
- Produces:
  - `export const AI_PROJECT_SENTINEL = "PANTHEON_AIPROJECT:";` `export const PROJECT_RESULT_SENTINEL = "PANTHEON_PROJECT:";` `export const SCAN_PROJECTS_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;`
  - `export type ItemKind = "dir" | "other" | "absent";`
  - `export interface ScannedProject { readonly name: string; readonly path: string; readonly card: "absent" | "unreadable" | ProjectCardFields; readonly purpose: string | undefined; readonly folders: Readonly<Record<(typeof LAYOUT_FOLDERS)[number], ItemKind>>; readonly git: ItemKind }`
  - `export interface ProjectScan { readonly projects: readonly ScannedProject[]; readonly dropped: number }`
  - `export function buildScanProjectsCommand(aiUsersRoot: string): RemoteCommand`
  - `export function parseScanProjectsOutput(stdout: string): ProjectScan` (never throws; sorted as `parseListProjectsOutput` sorts)
  - `export interface ProjectPlan { readonly aiUsersRoot: string; readonly name: string; readonly cardB64: string }`
  - `export function buildCreateProjectCommand(plan: ProjectPlan): RemoteCommand`
  - `export function buildAdoptProjectCommand(plan: ProjectPlan): RemoteCommand`
  - `export function buildWriteDirectoryCommand(aiUsersRoot: string, textB64: string): RemoteCommand`
  - `export type ProjectScriptReport = { readonly outcome: "created"; readonly committed: boolean } | { readonly outcome: "adopted" } | { readonly outcome: "written" } | { readonly outcome: "skipped" } | { readonly outcome: "failed"; readonly detail: string; readonly folderMade: boolean } | { readonly outcome: "unconfirmed"; readonly detail: "no_record" }`
  - `export function parseProjectScriptOutput(stdout: string, code: number): ProjectScriptReport` (never throws)
- Record grammars (one record per stdout line; foreign lines are ignored):
  - `PANTHEON_AIPROJECT:<path_b64>:<flags>:<card_b64 or ->` — `flags` is seven characters from `d` (directory), `o` (something else) and `-` (absent), in the order `Project.md`, `Identity`, `Project_Files`, `Artifacts`, `Handoff_docs`, `Skills`, `.git`; the card is the first `CARD_READ_BYTES` bytes of a regular-file `Project.md`.
  - `PANTHEON_PROJECT:created:committed`, `created:uncommitted`, `adopted:ok`, `written:ok`, `skipped:no-root`, `failed:<detail>`.
  - Details, all first-party literals the parser admits and nothing else. Create, before the folder exists: `git not found`, `root not writable`, `folder exists`, `mkdir failed`; create, after it (`folderMade: true`): `subfolders failed`, `card not written`, `git init failed`. Adopt: `folder missing`, `card exists`, `name in use`, `subfolders failed`, `card not written`. Directory: `write failed`. An unknown detail is reported as `the project script reported an unrecognised detail`.
- Script shapes (the implementer writes the bodies; `String.raw`, as `createSessionScript`):
  - **Scan:** `export LC_ALL=C`; the base64 guard; a root that is not a directory exits 2; a missing `<root>/Claude` prints nothing and exits 0; otherwise one record per depth-1 directory, hidden names skipped, symbolic links not followed (`find … -type d`), each record printed by the per-path shell of `find -exec sh -c '…' sh {} +` so a newline in a name cannot forge a record.
  - **Create:** the base64 guard; no `git` → `failed:git not found`; `mkdir -p '<root>/Claude'` or `root not writable`; `[ -e '<dir>' ]` → `folder exists`; plain `mkdir '<dir>'`; the five folders; the card decoded with a dry run first, as deliver-command.ts does; `git init -q`; `git add Project.md`; `git -c user.name=Pantheon -c user.email=pantheon@localhost -c commit.gpgsign=false commit -q -m 'Project created by Pantheon'` → `created:committed`, or `created:uncommitted` when the commit fails. No other git command, no `-p` below `<root>/Claude`.
  - **Adopt:** a `<dir>` that is a symbolic link or not a directory → `folder missing`; `Project.md` present in any form, a dangling link included → `card exists`; any of the five names present and not a directory → `name in use`, checked for all five before anything is made; then the missing folders; then the card → `adopted:ok`. No git command at all.
  - **Write directory:** `<root>` not a directory → `skipped:no-root`; decode into `'<root>/.Projects.md.tmp'`, then `mv -f` onto `'<root>/Projects.md'` → `written:ok`; else `write failed`.
- Builder checks, each a `ProbeError` naming the rule before any command text exists: the root (remote-directory rule); the name (`assertNewProjectName` for create, `assertProjectName` for adopt); the deepest path `<root>/Claude/<name>/Project_Files` (remote-directory rule, which carries the 512-byte bound); `cardB64` canonical base64 of at most `CARD_MAX_BYTES` bytes; `textB64` canonical base64 of at most `DIRECTORY_MAX_BYTES` bytes.

- [ ] **Step 1: Write the failing tests.**
  Builders and parsers: each value appears only single-quoted and the card only as base64; a name holding `'`, a `..` segment, a root holding `#` and a 5000-byte card are refused before any text exists, the message naming the rule only; a body line equal to the heredoc tag is refused by `mintScript`. Scan parser: a foreign line is ignored; bad base64, flags `xyz1234`, a path failing the directory rule and a basename failing `PROJECT_NAME_RE` are each dropped and counted; card `-` → `"absent"`; a card that is not Pantheon's → `"unreadable"` [Review Focus 2]; flags `ddddddd` → every folder `"dir"` and `git: "dir"`. Result parser: each literal maps as listed; an unknown detail is withheld; exit 126 without a record → `failed`; no record with exit 0 → `unconfirmed`; a non-zero exit beside a record → `failed`.
  Exec tests: create → the folder holds exactly `Project.md`, the five folders and `.git`; `git log --format='%an <%ae> %s'` prints one line `Pantheon <pantheon@localhost> Project created by Pantheon`; `git status --porcelain` is empty; the card's bytes equal the input. Create twice → the second is `failed:folder exists` and the first is untouched. Create with `GIT_CONFIG_GLOBAL` naming a config whose `core.hooksPath` holds a `pre-commit` that exits 1 → `created:uncommitted`, the tree is there, `git log` has no commit [Review Focus 5]. Create with a global config that sets `commit.gpgsign=true` and no user → `created:committed` [Review Focus 5]. Scan after a create → one record whose card equals the fields. Scan over a root holding a folder without a card, one with a hand-written `Project.md`, a hidden folder, a symbolic link to a folder and a folder whose name holds a newline → the first two are listed as `"absent"` and `"unreadable"`, the hidden one and the link are not listed, the newline name is dropped and counted, and no record is forged. A missing `<root>/Claude` → no record, exit 0; a missing root → exit 2. Adopt a folder holding `src/main.txt` and its own git history → the card and the five folders are added, `git rev-parse HEAD` is unchanged and `git status --porcelain` shows only `?? Project.md`. Adopt where `Project.md` exists → `failed:card exists` and the file's bytes are unchanged [Review Focus 2]. Adopt where `Artifacts` is a file → `failed:name in use` and none of the other four folders was made. Adopt a symbolic link → `failed:folder missing`. Write directory → the file equals the text, a second write replaces it, no `.Projects.md.tmp` is left; a missing root → `skipped:no-root`.
- [ ] **Step 2: Run** `npx vitest run test/console-project-command.test.ts test/console-project-command.exec.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement.** One module; the scripts follow `listProjectsScript` and `createSessionScript` in shape and comment style.
- [ ] **Step 4: Run** the same command → PASS on this Mac (BSD userland); CI runs it on Linux (GNU userland).
- [ ] **Step 5: Checkpoint** `task-04.patch`.

---

### Task 5: The directory refresher and the list, create and adopt routes

**Files:**
- Create: `src/console/project-directory.ts`, `src/http/routes/console-projects.ts`
- Modify: `src/http/routes/console.ts` (`ConsoleRoutesDeps` gains `readonly directory: DirectoryRefresher`; `registerConsoleProjectRoutes(app, deps, { stepUpAuth, logEvent, jsonOnly })` next to the session routes), `src/http/app.ts` and `src/server.ts` (the refresher is built once from the registry, settings, `sshPool.run`, the console store and `maskSecrets`, and handed to the console wiring)
- Test: `test/console-project-directory.test.ts`, `test/console-routes.test.ts` (`makeApp` gains a profile and the refresher; `fakeMachine` answers the new scripts by sentinel)

**Interfaces:**
- Consumes: Tasks 1 to 4; `listSessions`, `appendSubmitLog` (store); `buildListProjectsCommand`, `parseListProjectsOutput`, `admissiblePath` (session-command.ts); `requireElevated`, `sessionIdHash`; `remoteCommandFailure`.
- Produces (`project-directory.ts`):
  - `export type ProjectViewState = "ready" | "not_set_up" | "card_mismatch";`
  - `export interface ProjectView { readonly name: string; readonly path: string; readonly state: ProjectViewState; readonly projectId: string | null; readonly missing: readonly string[]; readonly running: string | null }`
  - `export interface MachineProjects { readonly projects: readonly ProjectView[]; readonly dropped: number; readonly scan: ProjectScan }`
  - `export type MachineProjectsResult = { readonly ok: true; readonly value: MachineProjects } | { readonly ok: false; readonly error: "unreachable" | "list_failed"; readonly message: string }`
  - `export interface ProjectReadDeps { readonly exec: (target: SshTarget, handle: string, command: RemoteCommand, opts?: RemoteCommandOptions) => Promise<RemoteCommandResult>; readonly store: SqliteConsoleStore; readonly mask: (t: string) => string; readonly now: () => string }` — the shape `ConsoleRoutesDeps.exec` already has.
  - `export async function readMachineProjects(account: MachineAccount, deps: ProjectReadDeps): Promise<MachineProjectsResult>` — runs the scan (6 s, `SCAN_PROJECTS_MAX_OUTPUT_BYTES`); keeps a record only when its path is exactly `<projectsBase>/<basename>` and the mask leaves it unchanged, counting the rest into `dropped`; `ready` when the card's Project ID equals a record of this owner and machine whose path is this path — a `pending` record is marked ready here (P4); `not_set_up` when the card is absent; `card_mismatch` otherwise; `missing` lists `Project.md` and the layout folders that are absent; `running` as the old list computes it.
  - `export type DirectoryOutcome = "written" | "skipped" | "failed";`
  - `export interface DirectoryRefresher { refresh(machine: string): Promise<DirectoryOutcome>; refreshAll(): Promise<void> }`
  - `export function createDirectoryRefresher(deps: ProjectReadDeps & { readonly registry: MachineLookup; readonly settings: ConsoleSettingsResult; readonly log?: PollerLogger }): DirectoryRefresher` (lines written with the house `writeLog` helper; default logger as elsewhere) — `refresh` reads the machine's projects and, when `projectsRoot` is set, the old list (a failed old list gives an empty "not yet moved" section and one warn line); renders; writes; never throws; one `console.directory_refresh` line `{ machine, outcome }`; a call made while one is running for that machine returns the running call's promise. `refreshAll` takes the profile's machines one after another.
- Produces (`console-projects.ts`) — `export function registerConsoleProjectRoutes(app: FastifyInstance, deps: ConsoleRoutesDeps, shared: ConsoleRouteShared): void`:
  - `GET /console/api/machines/:name/ai-projects` → 200 `{ user, root, base, projects: ProjectView[], dropped }`; the resolver's 400 / 409; 502 `{ error: "unreachable" | "list_failed", message }`.
  - `POST /console/api/machines/:name/ai-projects`, body `{ name: string }`. In order: step-up → resolver → body (`bad_request`, no audit row) → name shape (400 `refused_name`, with its `attempted` and `result` rows) → `attempted` row → the machine's projects and, when configured, the old list (either read failing → 200 `failed`, reason `scan_failed`, nothing created) → the duplicate check with `projectNameKey` over the new-layout folder names, the old-root folder names and `listProjects` (a match → 409 `{ error: "name_taken", existing: { name, place: "ai_users" | "old_root" } }`, result row `refused_name_taken`) → `insertPendingProject` (`ProjectNameTakenError` → the same 409) → the card → the create script (15 s, 64 KiB), built and run once → the report (`created` → ready; `failed` → the pending row deleted; `unconfirmed` or a dial that died after the script was sent → the pending row kept) → the `result` row (`project_created` / `project_created_uncommitted` / `failed` / `unconfirmed`) → `directory.refresh(machine)`, awaited, never failing the answer → 200 `{ outcome, name, path, projectId, message, directory }`.
  - `POST /console/api/machines/:name/ai-projects/adopt`, body `{ path: string }`. In order: step-up → resolver → body → containment (the path must resolve to exactly `<base>/<basename>`, else 400 `refused_root`; a basename failing `PROJECT_NAME_RE`, a path failing the remote-directory rule or one the mask alters → 400 `refused_name`; both with their rows) → `attempted` → `insertPendingProject` with origin `adopted` (taken → the 409 above) → the adopt script → report → record → `result` row (`project_adopted` / `failed` / `unconfirmed`) → `directory.refresh` → 200 with the same body shape.
  - Every audit row of these routes carries `owner`. One log line per request, `console.project` `{ machine, action: "create" | "adopt", outcome, correlationId, sessionIdHash, reason? }` — never the name, never the path.
  - Messages, exact: `project created`; `project created — the first commit was not made; commit Project.md yourself`; `project adopted`; `Create failed — ‹why›` and `Adopt failed — ‹why›`, with ` — the folder was made but not finished; adopt it from the list` added when `folderMade`; `Could not confirm — check the folder on the machine, then list again`. A list that could not be read before a creation gives `Create failed — the machine's folders could not be listed, so the name could not be checked` (fail closed: no name check, no project). `‹why›` per detail: `git not found` → `git is not installed on the machine`; `root not writable` → `the AI_Users folder could not be made`; `folder exists` → `a folder with that name is already there`; `mkdir failed` → `the folder could not be made`; `subfolders failed` → `the project's folders could not be made`; `card not written` → `Project.md could not be written`; `git init failed` → `git init failed`; `folder missing` → `the folder is not there any more`; `card exists` → `a file named Project.md is already there`; `name in use` → `a file is in the way of one of the project's folders`.

- [ ] **Step 1: Write the failing tests.**
  `readMachineProjects`: a scan of three folders — one whose card matches a ready record, one without a card, one with a foreign card — gives `ready`, `not_set_up`, `card_mismatch`; a record outside `<base>` or two levels deep is not listed and `dropped` is 1; a card whose ID matches a `pending` record flips it to `ready`; a thrown exec → `unreachable` with first-party text; exit 2 → `list_failed`.
  Refresher: the write command carries the rendered text as base64; the text lists the ready project with its last session taken from `listSessions`, the folder without a card under "Not set up yet" and an old-root folder under "Not yet moved into this layout"; two overlapping `refresh("Mac-Mini")` calls send one scan; a failing write resolves to `"failed"` and logs one warn line; `refreshAll` visits every machine of the profile once.
  Routes: every route is 401 without credentials; the POSTs are 403 `step_up_required` without the window, 403 `step_up_cookie_only` for the admin bearer, 415 for a form body and refused for a cross-site request. List: the three states; no profile → 409 `no_profile`; unreachable → 502 with first-party text. Create: the rows are `attempted` then `result` `project_created` with `owner: "karl"`; the store row is `ready`; the create command holds `'/Users/karl/AI_Users/karl/Claude/Project-B'` and the card only as base64; the body is `{ outcome: "project_created", name: "Project-B", path: "/Users/karl/AI_Users/karl/Claude/Project-B", directory: "written" }` plus `projectId` and `message`. `{ name: "game-shelf" }` while the old root lists `Game_shelf` → 409 `name_taken` with `existing: { name: "Game_shelf", place: "old_root" }`, no create command sent, result row `refused_name_taken` [Review Focus 1]; the same against a new-layout folder → `place: "ai_users"`. Two POSTs for one name started together → exactly one create command; the other is 409 `name_taken` [Review Focus 3]. The create exec throws after the script was sent → 200 `unconfirmed`, the row stays `pending`, a following GET whose scan shows the folder with that card answers `ready`, and no second create command was sent [Review Focus 4]. `failed:folder exists` → 200 `failed`, the pending row is gone and the name can be used again. `created:uncommitted` → `project_created_uncommitted` with its message. `{ name: "my app" }` → 400 `refused_name`, two rows, nothing dialled. Adopt: the happy path; `<base>/../x`, `<base>/a/b` and a folder of the old root → 400 `refused_root`; `failed:card exists` → 200 `failed` with `Adopt failed — a file named Project.md is already there`; adopt never sends a create command [Review Focus 2]. A failing directory write leaves the create answer at 200 `project_created` with `directory: "failed"`. Every body and every log line passes `expectFirstParty`, and no log line holds the name or the path.
- [ ] **Step 2: Run** `npx vitest run test/console-project-directory.test.ts test/console-routes.test.ts` → FAIL.
- [ ] **Step 3: Implement.** The route file follows `console-sessions.ts` section by section (resolution, write-ahead, run, result row, answer).
- [ ] **Step 4: Run** the same command → PASS; `npm run lint`, `npm run build` clean.
- [ ] **Step 5: Checkpoint** `task-05.patch`.

---

### Task 6: Start a session in a new-layout project; refresh the directory at sign-in

**Files:**
- Modify: `src/http/routes/console-sessions.ts`, `src/http/auth/operator-auth.ts`, `src/http/app.ts`
- Test: `test/console-routes.test.ts`, `test/browser-auth.test.ts`, `test/http-app.test.ts`

**Interfaces:**
- Consumes: `aiUsersRootFor`, `AI_SYSTEM_FOLDER`, `DirectoryRefresher`.
- Produces:
  - `POST /console/api/machines/:name/sessions`, `{ folder }`: admitted when it passes today's rule under `projectsRoot`, or when it resolves to exactly `<aiUsersRoot>/Claude/<name>` with `<name>` matching `PROJECT_NAME_RE`, the remote-directory rule holding and the mask leaving it unchanged. `{ newProject }` is unchanged and needs `projectsRoot`. A machine with an `aiUsersRoot` and no `projectsRoot` can start a new-layout project: there `{ newProject }` answers 409 `no_projects_root` and a `{ folder }` outside the new base answers 400 `refused_root`. A machine with neither root answers 409 `no_projects_root`, as today. `GET …/projects` is unchanged.
  - `AuthRoutesOptions` gains `readonly onSignIn?: () => void` — called once after `sessions.create()`, inside `try`/`catch`, never awaited; a throw writes one `auth.sign_in_hook_failed` warn line with the error's class and never changes the redirect.
  - `buildApp` passes `onSignIn: () => { void directory.refreshAll(); }` to `registerAuthRoutes` when the console is wired.

- [ ] **Step 1: Write the failing tests.** `{ folder: "/Users/karl/AI_Users/karl/Claude/Project-B" }` → 200 `created_session`, the path single-quoted in the create-session command; `…/Claude/Project-B/sub`, `…/Claude` and `…/AI_Users/karl` → 400 `refused_root`; with only an `aiUsersRoot` configured, `{ folder }` in the base works and `{ newProject: "x" }` is 409 `no_projects_root`; every existing new-session test stays green unchanged. Sign-in with the right passphrase calls `onSignIn` once and still redirects to `/harness`; an `onSignIn` that throws leaves the 302 and writes the warn line; a wrong passphrase does not call it; `buildApp` with the console wired calls `directory.refreshAll` on sign-in.
- [ ] **Step 2: Run** `npx vitest run test/console-routes.test.ts test/browser-auth.test.ts test/http-app.test.ts` → FAIL.
- [ ] **Step 3: Implement.** In `console-sessions.ts` the second root is one more admissibility branch in `resolveTarget`; nothing else in that file changes.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Checkpoint** `task-06.patch`.

---

### Task 7: The page — three sections in the New session dialog

**Files:**
- Modify: `src/http/console-page.ts` (`CONSOLE_CLIENT_JS`, CSS for the new rows)
- Test: `test/console-page.test.ts` (jsdom)

**Interfaces:**
- Consumes: the three routes of Task 5 and the start route of Task 6; the client's `mk`, `tx`, `str`, `send`, `postWithStepUp`, `ensureElevated`, `stepUpWords`, `openClaude`, `projectOf`, `addPendingProject`.
- Produces, inside `openSessionDialog`, in this order: the status line; the heading `Projects in AI_Users` and the list `data-ai-project-list`; the heading `New project` and the form `data-ai-new-project-form` (input `data-ai-new-project-name`, hint `data-ai-new-project-hint`, tree `data-ai-new-project-tree`, button `data-ai-create-project`, its own status line `data-ai-project-status`); the heading `Folders under the old projects root (until they are moved)` above today's list and form, which keep their markup and behaviour.
- Row texts, exact: `‹name› — ○ start Claude here`; `‹name› — ● running — open it`; `‹name› — ◇ not set up` with a button `Adopt`; `‹name› — ⚠ its card does not match Pantheon's record` (it starts or opens like a ready row).
- Adopt, inline in the row: the button is replaced by `Add ‹what is missing, comma separated› to ‹name›? Nothing inside is moved or renamed, and nothing is committed.` and the buttons `Confirm adopt` and `Cancel`.
- Section states, exact: loading `… listing projects on ‹machine›`; empty `No projects in AI_Users yet — create one below.`; 409 `no_profile` or `no_ai_users_root` → `⚠ no AI_Users root configured for this machine` (the form is disabled, the old section works); any other failure `✕ ‹first-party message›`.
- Hint texts, exact (the mockup's): `○ Type a name.`; `✕ Use letters, digits, _ and - only.`; `! A project named ‹existing› exists. Nothing is created. Open it from the list instead.`; `✓ The name is free. It is stored as ‹clean›. This will be created:` followed by the tree

  ```
  ‹base›/‹clean›/
    Project.md
    Identity/
    Project_Files/
    Artifacts/
    Handoff_docs/
    Skills/
  ```

  `‹clean›` is the typed text trimmed with each run of spaces turned into `_`. The check compares the key of `‹clean›` (lower-case, without spaces, `_` and `-`) with every name of both lists; it is a hint, the server decides. The Create button is enabled only in the `✓` state and while step-up is available.
- Outcome lines, exact: `✓ Created ‹name›. Start Claude in it from the list above.`; `⚠ Created ‹name› — the first commit was not made; commit Project.md yourself.`; `✓ Adopted ‹name›.`; 409 → `! A project named ‹existing› exists. Nothing was created.`; `failed` → `✕ ‹message›`; `unconfirmed` → `⚠ ‹message›`; `directory` other than `written` adds ` The directory file was not updated.`; step-up, signed-out and unavailable answers use the wording `sessionOutcome` has. After `project_created`, `project_created_uncommitted` or `project_adopted` the list is fetched again.

- [ ] **Step 1: Write the failing tests.** The four section states with their texts; one row per state with the texts above; typing `my app` shows the `✓` hint with `stored as my_app` and the tree's first line `‹base›/my_app/`; typing `Game shelf` while either list holds `game_shelf` shows the `!` hint and the button is disabled; `a.b` shows the `✕` hint; Create sends `POST …/ai-projects` with `{ "name": "my_app" }` after step-up and then fetches the list again; `Adopt` sends nothing, `Confirm adopt` sends `{ "path": … }`, `Cancel` restores the row; each outcome line; a 409 `no_ai_users_root` leaves the old list usable and its existing tests green; clicking a ready row posts `{ folder: path }` to `…/sessions`; every new button has a visible text label; the `innerHTML` spy records no write.
- [ ] **Step 2: Run** `npx vitest run test/console-page.test.ts` → FAIL.
- [ ] **Step 3: Implement.** ES5-style client code as the rest of `CONSOLE_CLIENT_JS`. Mark `build_loop:implemented`.
- [ ] **Step 4: Run** `npx vitest run test/console-page.test.ts test/console-routes.test.ts` → PASS; then `npm test`, `npm run lint`, `npm run build` → all clean.
- [ ] **Step 5: Checkpoint** `task-07.patch`.

---

### Task 8: Security audit, documentation, record, commit, deploy

**Files:**
- Create: `docs/security-audits/identity-slice-1-projects-security-audit.md`, `docs/api and interfaces/console-projects.md`
- Modify: `FEATURES.md`, `CHANGELOG.md`, `PROJECT_BIBLE.md`, `docs/user-guide.html`, `deploy/README.md`, `docs/ADR documentation/ADR-0012-identities-per-project-profiles-t0-handed-down.md`

- [ ] **Step 1: Security audit (Phase 2.4).** `semgrep scan --config auto` over the new and changed source files and `gitleaks dir src` in `services/control-plane`; then one fresh reviewer on the top-tier model at max effort, given the diff, this plan and the design — not this session's conclusions. The reviewer checks at least: every interpolation in the four scripts; containment of every reported path; the base64 paths; what reaches logs and error bodies; the pending-record flow under failure; the directory file as a channel for text from one project's card into a file other sessions can read (TM-030). Fix what is reachable test-first; record the rest as residuals in the audit file with TM-020, TM-030 and TM-034. Mark `build_loop:security_audit`.
- [ ] **Step 2: Documentation.** `FEATURES.md` Feature 17; `CHANGELOG.md` under Added, Data Model and Security; `PROJECT_BIBLE.md` §4 (TM-034: the slice-1 controls as built), §5 (DM-7: `console_project` as built, the `owner` column), §9 (C.9's New session line; C.10: the three sections as built); `docs/user-guide.html` (projects in AI_Users, Adopt, `Projects.md`, the `profiles` key); `deploy/README.md` (the `profiles` key with both machines' roots); `docs/api and interfaces/console-projects.md` (the three routes, their bodies and refusals); ADR-0012 gains "Follow-up (slice 1 built)" with calls P1 to P9 as Karl left them. Mark `build_loop:documentation_updated`.
- [ ] **Step 3: Record and commit.** `scripts/test-gate.sh --record-feature "identity-slice-1-projects"`; mark `build_loop:feature_recorded`; `/self-review-diff`; stage each file by name; the commit card (`feat(console): projects in the AI_Users layout — create, adopt, list (identity slice 1)`); commit after Karl's approval; he pushes; CI on the new commit is read before the deploy.
- [ ] **Step 4: Deploy (change card first; Karl approves it).** Read each machine's home folder and account name (`printf '%s\n' "$HOME"; id -un` over the existing SSH path); the card proposes `<home>/AI_Users/<account>` as each `aiUsersRoot` and Karl confirms or names another. Then on VM 1093: `git pull --ff-only`; copy `dist` to a dated backup; `npm run build`; set `PANTHEON_BUILD=<commit>` on its line of `services/control-plane/.env.local`; back up `console-settings.json` and add the `profiles` key; `sudo systemctl restart pantheon-admin@pantheon`. Verify: the service is active, `x-pantheon-build` shows the commit, and the `console.routes_mounted` line says `settingsOk: true`.
- [ ] **Step 5: Live check on Mac-Mini and Linux-Dev,** with Karl signed in: create `Pantheon_slice1_check` → the folders, the card and one commit exist on the machine; it is listed as ready; a Claude session starts in it; creating `pantheon-slice1-check` is refused as taken; a hand-made folder beside it is listed as not set up and adopted; `Projects.md` lists both; signing out and in again renews the file's time. Remove the two throwaway folders afterwards under their own change card. Write the handoff.

---

## Self-review notes (done while writing)

- **Design coverage:** §7.1 → Task 1 (with call P1); §7.3 new project, name check, card, first commit → Tasks 2, 4, 5, 7; Adopt → Tasks 4, 5, 7; `Projects.md` and its three triggers (created, adopted, sign-in) → Tasks 2, 5, 6; the transition beside the old root → Tasks 6 and 7; §6.2 the record with its owner → Task 3, and the card as a view of the record → Task 5's `card_mismatch`; §10's three provisions → Tasks 1 and 3; §8 and §9 → Tasks 4 and 5; §7.5 "a session without an identity can still be started" → Task 6.
- **Deliberately not in this slice:** the "+ New" dialog's New / Existing shape and the refusal of a session start when a head disagrees with the record (slices 3 and 4); the identity lines of the card beyond `none yet` (slice 3); the `Identity/` exclude line (slice 3, call P8); the migration.
- **Type check across tasks:** `ProjectCardFields` is what Task 2 renders, what Task 4's scan returns in `card`, and what Task 5 compares with `ConsoleProjectRow`; `MachineAccount.projectsBase` is the one base Tasks 5, 6 and 7 use; `ProjectScriptReport` covers all four scripts; the four new outcomes of Task 3 are exactly the ones Task 5 writes.
- **A "changed" project** (design §7.3) has no trigger of its own in this slice: nothing changes a project here except Create and Adopt. Slice 3 calls `directory.refresh` when identities are assigned.
