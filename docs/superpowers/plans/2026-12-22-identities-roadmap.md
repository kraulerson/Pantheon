# Identities for terminal sessions — roadmap of the first version

**Spec:** `docs/superpowers/specs/2026-12-19-identities-projects-profiles-design.md` (approved 2026-12-22), §11.1.
**Decision record:** `docs/ADR documentation/ADR-0012-identities-per-project-profiles-t0-handed-down.md`.

This file orders the eight slices and says what each one needs before it starts. It is not an implementation plan.
Each slice gets its own plan under `docs/superpowers/plans/`, written just before the slice is built and approved by
Karl before any code. Each slice is one Build Loop and one feature (17 to 24, the next free numbers in `FEATURES.md`
today; they shift if another feature lands in between). UAT follows every second slice (sessions 8 to 11). The migration of the existing project folders is a separate plan with its own approval, written
once slices 1 to 4 are in use (design §11.2).

| # | Slice | Feature | Plan | UAT after |
|---|---|---|---|---|
| 1 | Projects in the new layout | 17 | `2026-12-22-identity-slice-1-projects.md` | |
| 2 | Templates and T0 | 18 | to write | session 8 |
| 3 | Identities | 19 | to write | |
| 4 | Sessions as an identity | 20 | to write | session 9 |
| 5 | The session pane | 21 | to write | |
| 6 | Memory | 22 | to write | session 10 |
| 7 | Sub-identity calls | 23 | to write | |
| 8 | Upload and download | 24 | to write | session 11 |

## Slice 1 — projects in the new layout

- **Gives Karl:** create a project in `AI_Users/<system user>/Claude/<project>`, adopt a folder that is already
  there, see both listed, start a plain Claude session in one, and a generated `Projects.md`.
- **Lays down for later slices:** the profile entry, the account resolver, the project record with its owner, the
  card format, the scan.
- **Threat rows:** TM-034 (start values and what a machine reports), TM-020.

## Slice 2 — templates and T0

- **Gives Karl:** the list of templates from the private GitHub repository; a T0 he approves inside the passphrase
  window; the approved text stored in Pantheon.
- **First task:** decide how Pantheon reads the repository — GitHub's interface, or a read-only copy on the VM
  (design §14 call 25) — and where the read-only credential sits as a secret file.
- **Needs from Karl before it starts:** the private repository exists. The six first templates are written beside
  this slice as content, drafted from the Alden identity documents; he edits them.
- **Threat rows:** TM-029.

## Slice 3 — identities

- **Gives Karl:** an identity created fresh from a template whose T0 is approved, or copied from another project on
  the same machine; named or general; its record (ID, template, memory ID and store).
- **Also here:** `Identity/<identity>/` as its own git repository with Pantheon committing each change; the line
  `Identity/` in the project repository's local exclude file (moved here from slice 1, where no identity folder
  exists yet); the check that the generated heads of `identity.md`, `memory.md` and `Project.md` agree with the
  record; the two identity lines of the project card filled in.
- **Threat rows:** TM-029, TM-030.

## Slice 4 — sessions as an identity

- **First tasks, each a short test on a real machine before any design is fixed** (design §4, not verified yet):
  whether an `Edit(path)` rule also stops a shell command from writing that file; how rules passed with `--settings`
  combine with a project's own settings; whether `--append-system-prompt-file` exists as its own option; how a folder
  of skills outside `.claude/skills` is made available to a session; whether a reopened conversation can take a
  changed T0 without rebuilding its instructions on every message.
- **Gives Karl:** a session started as an identity with the handed-over bundle and the tier rules; reopen with
  `--resume`; conversations after `/clear`; the session list names project and identity; "+ New" becomes New /
  Existing.
- **Threat rows:** TM-028, TM-029, TM-034.

## Slice 5 — the session pane

- **Gives Karl:** scrolling back, the position label and "↓ Latest"; the input box with Send as a new send path under
  Submit's rules.
- **Threat rows:** TM-031.

## Slice 6 — memory

- **Gives Karl:** the per-identity memory connection, the project instruction and the memory register on the
  project's card.
- **Needs from Karl before it starts:** the line of his global rules that forbids memory collections other than
  `dev-memory` is changed.
- **Threat rows:** TM-030.

## Slice 7 — sub-identity calls

- **First task:** check on a real machine that an ask rule on the call command prompts as an ask rule on `git push`
  does (design §4, not verified yet).
- **Gives Karl:** the call command, his approval before every call the AI starts, the called run and its log shown
  under the primary.
- **Threat rows:** TM-032.

## Slice 8 — upload and download

- **Gives Karl:** files into and out of a project's folders over the SSH path Pantheon already has; a size limit;
  an audit row per transfer.
- **Threat rows:** TM-033.

## Settled later, not blocking slice 1

- Which slices make a "working MVP" (design §15).
- The upload size limit (slice 8's plan).
- The name of the templates repository (before slice 2).
