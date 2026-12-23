# Interface — projects in the AI_Users layout (identity slice 1, Feature 17)

Three console routes that list, create and adopt project folders under
`<aiUsersRoot>/Claude/` on a dev machine, the settings key that says where that root is, Pantheon's
record of each project, and the four remote commands behind them. Design of record:
`docs/superpowers/specs/2026-12-19-identities-projects-profiles-design.md` §6.1, §6.2, §7.1, §7.3;
ADR-0012; threat rows TM-020, TM-030 and TM-034.

All three routes sit behind the operator guard (admin bearer or session cookie; a keycard bearer is
refused as on every admin route), answer JSON with `Cache-Control: no-store` and have no HEAD. The two
POST routes take `application/json` only (anything else is 415), are refused cross-site by the app
rule, and need the passphrase window (step-up), as New Session does.

## Settings — the `profiles` key of the console settings file

```json
{
  "profiles": {
    "karl": {
      "machines": {
        "Mac-Mini":  { "aiUsersRoot": "/Users/karl/AI_Users/karl" },
        "Linux-Dev": { "aiUsersRoot": "/development/AI_Users/karl" }
      }
    }
  }
}
```

| Entry | Rule | Refusal (entry name, then the rule; never the value) |
|---|---|---|
| `profiles` | optional; a JSON object with **exactly one** profile | `must be a JSON object`; `must hold exactly one profile in this version` |
| `profiles["<user>"]` | the key is the user's name: a lowercase letter, then lowercase letters, digits, `_` or `-`, up to 32 | `key must be a user name (…)`; an unknown field `is not a known profile setting` |
| `…machines["<name>"]` | the key is a registered machine's logical name; `machines` may be left out | `key must be a dev-machine logical name`; an unknown field `is not a known profile machine setting` |
| `…aiUsersRoot` | an absolute path of at most 400 bytes that passes the remote-directory rule (no single quote, `#`, control character, lone surrogate, bidirectional control or `..` segment) | `must be an absolute path (a string starting with '/')`; the directory rule's own words; `must be at most 400 bytes`; `must not overlap the machine's projectsRoot` |

- The two paths in the block above are examples; the real ones are set at the deploy.
- The root is stored in resolved form: a trailing `/` and an empty or `.` segment are dropped.
- **Overlap:** `<aiUsersRoot>/Claude` must not equal, contain or lie inside the same machine's
  `machines.<name>.projectsRoot`, so the two lists never show one folder twice.
- A file without `profiles` stays valid. Every route below then answers 409 `no_profile`.
- The old key `machines.<name>.projectsRoot` is unchanged and still places the shell drawer and the
  old list.

`src/console/settings.ts`: `ProfileSettings`, `ProfileMachineSettings`, `aiUsersRootFor(settings, name)`,
`PROFILE_USER_RE`, `MACHINE_KEY_RE`, `AI_USERS_ROOT_MAX_BYTES` (400), `AI_SYSTEM_FOLDER` (`"Claude"`).

## Who and where — `src/console/profile.ts`

`machineAccountFor(name, { registry, settings })` is the one place that answers which account the
user works under on a machine. It fails closed in this order:

| Check | Answer |
|---|---|
| the name is not a machine key (`MACHINE_KEY_RE`) | 400 `{ "error": "unexpected machine name" }` |
| the registry's rule: unknown, disabled or unprovisioned | 409 `{ "error": "not_connectable", "message": "…" }` |
| no profile (or a refused settings file) | 409 `{ "error": "no_profile" }` |
| the profile has no root for that machine | 409 `{ "error": "no_ai_users_root" }` |

On success: `{ user, conn, aiUsersRoot, projectsBase }` with `projectsBase = <aiUsersRoot>/Claude`.
`operatorUser(settings)` is the profile's user, or `undefined`.

## `GET /console/api/machines/:name/ai-projects` (guard only)

200:

```json
{
  "user": "karl",
  "root": "/Users/karl/AI_Users/karl",
  "base": "/Users/karl/AI_Users/karl/Claude",
  "projects": [
    { "name": "Project-B", "path": "/Users/karl/AI_Users/karl/Claude/Project-B", "state": "ready",
      "projectId": "3f2c9a4e-8b1d-4c7a-9e5f-0a1b2c3d4e5f", "missing": [], "running": null }
  ],
  "dropped": 0
}
```

| Field | Meaning |
|---|---|
| `state` | `ready`: the folder's card names a record of this user and machine whose path is this folder. `not_set_up`: no `Project.md` — also a project Pantheon has a record of whose card went missing (Adopt writes it again). `card_mismatch`: a `Project.md` that is not Pantheon's card, or a card no record matches |
| `projectId` | the record's ID for `ready`; `null` otherwise (a card's own claim is never passed on) |
| `missing` | `Project.md` when there is none, and each layout folder that is absent — what Adopt would add |
| `running` | the project key of a live session of this machine in that folder, or `null` |
| `dropped` | reports of the machine that are not shown: outside the grammar, not exactly `<base>/<name>`, or a path the console mask would alter |

Other answers: the four of `machineAccountFor`; 502 `{ "error": "unreachable", "message }` when the
dial throws; 502 `{ "error": "list_failed", "message" }` when the scan exits non-zero (exit 2: something
that is not a folder sits where the root should be). A root that is not there yet is an empty list:
the first Create makes it. Messages are first-party text.

The listing is also where records are reconciled with the machine (`readMachineProjects` in
`src/console/project-directory.ts`): a `pending` record whose folder shows its card becomes `ready`;
a `pending` record older than five minutes whose folder shows no such card is removed. A `ready`
record is never removed by a listing — a disk that is not mounted lists as empty too — so a project
whose folder was removed or renamed outside Pantheon keeps its record and its name.

## `POST /console/api/machines/:name/ai-projects` — create (step-up)

Body `{ "name": "<name>" }`. A new name is 1 to 64 letters, digits, `_` or `-`, starting with a letter
or digit. Order of checks: step-up → account → body → name → `attempted` audit row → the machine's
projects and, when it has one, the old root's folders → the name check → the `pending` record → the
card → the create script (15 s, 64 KiB), built and run once → the record → the `result` row → the
directory file → the answer. Creating does not start a session.

| Answer | When |
|---|---|
| 200 `{ outcome, name, path, projectId, message, directory }` | every reported outcome (below) |
| 400 `{ "error": "bad_request" }` | the body is not an object with a string `name`; no audit row |
| 400 `{ "error": "refused_name" }` | the name is outside the rule, or its path is one the console mask would alter; two audit rows, nothing dialled |
| 409 `{ "error": "name_taken", "existing": { "name", "place" } }` | the name's comparison key (lower case, without spaces, `_` and `-`) matches a listed folder of the layout (`place: "ai_users"`), one of Pantheon's records without such a folder — a creation under way, or a folder removed or renamed outside Pantheon (`place: "record"`) — or a folder of the old root (`place: "old_root"`); result row `refused_name_taken` |
| 403 `step_up_required` / `step_up_cookie_only`, 503 `step_up_unavailable` | as New Session |
| 400 / 409 of `machineAccountFor` | before the body is read |

| `outcome` | `message` | Record | `projectId` |
|---|---|---|---|
| `project_created` | `project created` | `ready` | the record's |
| `project_created_uncommitted` | `project created — the first commit was not made; commit Project.md yourself` | `ready` | the record's |
| `failed` | `Create failed — ‹why›` | removed | `null` |
| `unconfirmed` | `Could not confirm — check the folder on the machine, then list again` | kept `pending` | the record's |

- `‹why›` is first-party text: the script's detail in the page's words (`git is not installed on the
  machine`, `the AI_Users folder could not be made`, `a folder with that name is already there`, `the
  folder could not be made`, `the project's folders could not be made`, `Project.md could not be
  written`, `git init failed`), `‹machine› unreachable — …` when the dial failed before the script was
  sent, `the plan was refused`, or `the machine's folders could not be listed, so the name could not be
  checked` (nothing is created when either list cannot be read).
- When the folder was made before the script stopped, the message ends with ` — the folder was made
  but not finished; adopt it from the list`. Such a folder never holds a card (the script makes the
  repository before it writes the card), so the list shows it as not set up and Adopt completes it.
- `directory` is what became of `Projects.md`: `written`, `failed`, `blocked` (a `Projects.md` that
  Pantheon did not write, or a link of that name, is in its place and was left as it is), or `skipped`
  (the root is not on the machine, or nothing reached the machine so there was nothing to rewrite). It
  never fails the answer.
- Two requests for one name at once: one reaches the machine, the other is 409 `name_taken`. The
  store's two unique indexes are the backstop.

## `POST /console/api/machines/:name/ai-projects/adopt` (step-up)

Body `{ "path": "<absolute path>" }`. The path must resolve to exactly `<base>/<name>`; what was
typed is used for nothing else. Order: step-up → account → body → containment and name → `attempted`
→ the `pending` record (origin `adopted`) → the adopt script → as for create.

| Answer | When |
|---|---|
| 200, the same body | outcomes `project_adopted` (`project adopted`), `failed` (`Adopt failed — ‹why›`), `unconfirmed` |
| 400 `{ "error": "refused_root" }` | not exactly one level below the base (the base, a sibling, two levels down, the old root, a relative path); two audit rows |
| 400 `{ "error": "refused_name" }` | the folder's name is outside the folder-name rule (letters, digits, space, `.`, `_`, `-`; no leading dot), the path fails the directory rule, or the mask would alter it; two audit rows |
| 409 `name_taken` with `place: "record"` | another record holds the folder's name key, or a `pending` record holds its path |

Adopt `‹why›`: `the folder is not there any more`, `a file named Project.md is already there`, `a file
is in the way of one of the project's folders`, `the project's folders could not be made`, `Project.md
could not be written`. The route sends no create command and no git runs.

**A folder that already has a `ready` record of this user** (a project whose `Project.md` went missing
from the working tree; the list shows it as not set up): nothing is inserted. The card is written
again for that record — its Project ID, its creation time — the answer is `project_adopted` with the
message `project adopted — Project.md was written again for the record Pantheon already had`, and the
result row's reason is `card_restored`. If that write fails the record stands and `projectId` in the
answer is still the record's. This is also how a project whose folder was removed comes back: make the
folder again under its name, then adopt it.

## Starting a session in a project — `POST /console/api/machines/:name/sessions`

`{ "folder": "<path>" }` is admitted when it passes the old rule under `projectsRoot`, **or** when it
resolves to exactly `<aiUsersRoot>/Claude/<name>` with a name that matches the folder-name rule, a
path that passes the directory rule and that the mask leaves unchanged. `{ "newProject" }` is
unchanged and needs `projectsRoot`: on a machine with only an AI_Users root it answers 409
`no_projects_root` (no audit row). A machine with neither root answers 409 `no_projects_root`.
`GET …/projects` is unchanged.

## Audit and log lines

- Every Create and Adopt writes an `attempted` row before any dial and a `result` row after, in
  `console_submit_log`, each with `owner` (the profile's user). Result outcomes: `project_created`,
  `project_created_uncommitted`, `project_adopted`, `failed`, `unconfirmed`, `refused_name`,
  `refused_root`, `refused_name_taken`. A row that cannot be written fails the request (500); nothing
  is dialled without its write-ahead row.
- `console.project` `{ machine, action: "create" | "adopt", outcome, correlationId, sessionIdHash,
  reason? }` — one line per request; never the project's name, never its path. A caught error adds
  its class and code only.
- `console.project_denied` `{ action, reason, correlationId }` — a step-up denial (warn).
- `console.directory_refresh` `{ machine, outcome }` with outcome `written`, `skipped`, `blocked` or
  `failed` (warn for the last two); `console.directory_old_list_failed` `{ machine }`;
  `auth.sign_in_hook_failed` and `console.directory_refresh_all_failed` (the error's class only).
- A refresh asked for while one runs for the same machine waits for one further run, which every such
  call shares; two runs for one machine never overlap.

## Record — table `console_project` (`src/console/store.ts`)

| Column | Notes |
|---|---|
| `project_id` | primary key; a lower-case UUID minted by Pantheon; the card's head shows it |
| `owner` | the profile's user |
| `machine`, `ai_system`, `name`, `name_key`, `path` | `name_key` is the comparison key |
| `origin` | `created` or `adopted` (CHECK) |
| `state` | `pending` or `ready` (CHECK) |
| `version`, `created_at`, `updated_at` | as every table |

Unique: `(owner, machine, ai_system, name_key)` and `(machine, path)`. Methods:
`insertPendingProject` (throws `ProjectNameTakenError` when an index refuses the row),
`markProjectReady`, `deletePendingProject` (a `pending` row only), `listProjects(owner, machine)`.
`console_submit_log` gains the nullable column `owner`. Both changes are additive. The card's
`Created` line is the record's `created_at`. `lastSessionByFolder(machine, exceptTmuxPrefix)` gives the
newest `last_seen_at` per folder without the session list's cap of 500 rows.

## The card and the directory file — `src/console/project-card.ts`

`renderProjectCard(fields)` writes `Project.md`: a generated head (marker line, `# <name>`, Project ID,
AI system, Created, Primary identity, Sub-identities, end marker) and a free part for the user.
`parseProjectCardHead(text)` accepts exactly that shape inside the first 2,048 bytes and nothing else.
`cardPurposeLine(text)` is the first line of the free part that is not blank, a heading or the
placeholder, at most 160 code points; none when the line holds a control or bidirectional-control
character, another character a reader cannot see (zero-width, a tag, a byte-order mark, a variation
selector, a filler, the braille blank) or a Unicode line or paragraph separator. Most coloured emoji
carry a variation selector (U+FE0F), so a purpose line with one of them is not used either. `renderProjectsDirectory(input)` is the text of `Projects.md`, at
most 48 KiB, cut at an entry boundary with a closing count; it begins with
`PROJECTS_DIRECTORY_MARKER` (`<!-- Generated by Pantheon`).

`Projects.md` lists ready projects in a table, then **Not set up yet** (name and path only — also a
folder whose card does not match), then **Not yet moved into this layout**: the folders of the old
root, each written only when every part of its path below that root is a listable folder name. The
others are counted in one closing line of the section, and none of their text is written.
A ready row's AI system, identities and creation time come from Pantheon's record, never from the
card (the record holds no identity in this slice, so those two columns read `none yet` and `none`);
the last session is the newest Pantheon saw in the folder; the purpose line is the one thing taken
from the card. The file is rewritten after every Create and Adopt and at each sign-in — unless a
`Projects.md` that Pantheon did not write is in its place.

## Remote commands — `src/console/project-command.ts` (a `RemoteCommand` mint site)

| Builder | Script |
|---|---|
| `buildScanProjectsCommand(aiUsersRoot)` | reads only: depth-1 folders of `<root>/Claude`, hidden names skipped, links not followed; per folder seven existence flags and the first 2,048 bytes of a `Project.md` that is a regular file and not a link. Exit 2 when the root is something other than a folder |
| `buildCreateProjectCommand({ aiUsersRoot, name, cardB64 })` | unsets `GIT_DIR` and its relatives and git's author and committer variables; `mkdir -p <root>/Claude`; refuses anything already at the project path; plain `mkdir`; the five folders; `git init`; then the card; `git add Project.md`, one commit as `Pantheon <pantheon@localhost>` with signing off for that commit |
| `buildAdoptProjectCommand({ aiUsersRoot, name, cardB64 })` | refuses a folder that is a link or missing, any `Project.md`, and a layout name that is a link or not a folder; then the missing folders and the card. No git |
| `buildWriteDirectoryCommand(aiUsersRoot, textB64)` | leaves a link named `Projects.md` (tested first, whatever it points to), and a non-empty file that does not begin with `<!-- Generated by Pantheon` (its first 26 bytes, read with `head -c`), as they are (`failed:foreign file`); otherwise decodes into `.Projects.md.tmp` and renames it onto `Projects.md`; never makes the root |

Every value passes its allow-list before any command text exists and is then single-quoted; the
card and the directory text travel as canonical base64 only. Records (one per stdout line):

```
PANTHEON_AIPROJECT:<path_b64>:<flags>:<card_b64 or ->      flags: 7 of d (folder), o (something else), - (absent)
                                                            for Project.md, Identity, Project_Files, Artifacts,
                                                            Handoff_docs, Skills, .git
PANTHEON_PROJECT:created:committed | created:uncommitted | adopted:ok | written:ok | skipped:no-root
PANTHEON_PROJECT:failed:<detail>                            detail is one of the module's literals
```

`parseScanProjectsOutput` drops and counts every record outside the grammar;
`parseProjectScriptOutput` withholds a detail it does not know, reads no record at all as `unconfirmed`
(except exit 126 or 127, which is `failed`), and a non-zero exit beside a record as `failed`.
