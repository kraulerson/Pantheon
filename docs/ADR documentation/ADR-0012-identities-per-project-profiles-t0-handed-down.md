# ADR-0012: Identities for terminal sessions — per-project profiles, T0 handed down by Pantheon

**Status:** Accepted
**Date:** 2026-12-22
**Phase:** Phase 2 — new MVP scope by Orchestrator ruling (PRODUCT_MANIFESTO §5 amendment 2026-12-22)
**Spec:** `docs/superpowers/specs/2026-12-19-identities-projects-profiles-design.md` (approved 2026-12-22, Z1, after one builder check, Karl's answers of 2026-12-19, 2026-12-20 and 2026-12-22, and his review of clickable mockups, S1)
**Relates to:** ADR-0005 (terminal tabs, key custody), ADR-0010 (Maestro Console: Submit and its passphrase window; two of its binding shapes are narrowed here), ADR-0011 (one SSH connection per machine); the chat-side identity model (Bible §7; §5 DM-4, DM-6 — not rewritten, parked by H2); rulings G1, H2, K1, L2, N1 (2026-12-19); TM-020, TM-025, TM-028 to TM-034; Manifesto Will-Not-Have "public / multi-tenant exposure" and "runtime identity context-injection"

## Context

The console starts a bare `claude` in a project folder. Who that session is, which rules it follows and what it
remembers come from whatever files happen to be in the folder and in the account's home. Karl's whiteboard of
2026-12-19 asks for selectable AI identities: sign in, a profile, projects under it, and for each project its work,
its identity and callable sub-identities, artifacts and supporting documents, with the tiered rules of the Alden
identity system (T0 immutable, T1 changed with the user's approval, T2 changed freely).

Constraints in force when this was decided:

- **One operator.** The Manifesto's Will-Not-Have list forbids multi-tenant exposure and any identity swap inside a
  running session.
- **A chat-side identity plan exists on paper** (one identity = one Peta user, authorization decided at the gateway,
  CC3). It does not cover terminal sessions and is not built for them.
- **Two binding shapes of ADR-0010:** "nothing installed on dev machines (D9)" and "nothing a session wrote is ever
  sent back into a session".
- **One account per machine.** A dev machine is registered with one account and one key, so every session runs as
  that account. Checked 2026-12-19: the macOS user-level immutable flag (`chflags uchg`) is cleared by the owning
  account (tested); the system-level flag needs an administrator (tested), and so does Linux `chattr +i` (its manual
  page). A lock the user can open without an administrator, the identity can open too.
- **Claude Code as it is** (design §4, verified 2026-12-19 on 2.1.352): resuming by conversation ID survives a folder
  move and `--continue` does not; the system prompt, appended text included, is recorded on a conversation's first
  request and reused on resume until the conversation is compacted; permission rules `deny`, `ask` and `allow` take
  `Edit(path)` and `Bash(pattern)`.
- **Files other tools own.** Projects set up by Solo Orchestrator or the CDF guardrails own `CLAUDE.md` and
  `.claude/` in their folders.

## Options Evaluated

| Option | Description | Pros | Cons |
|--------|------------|------|------|
| **Who it is built for (Decision G)** | | | |
| G2 | Full multi-user now: accounts, roles, an account per person on each machine, separation tests on every feature | Ready for a second person on day one | A large amount of security work for people who cannot be described yet |
| G3 | One user, no provisions | Least work now | Adding people later means reworking stored data and moving project folders, which cuts projects off from their Claude history |
| **G1 (chosen)** | One user now, with three provisions: an owner on every record; the projects root and settings belong to a profile, not to a machine; one place answers which machine account a user uses | Builds in the three things that are expensive to add later; the Will-Not-Have stands | The owner label is bookkeeping, not a wall, until people have separate machine accounts |
| **Relation to the chat-side identity plan (Decision H)** | | | |
| H1 | Replace: the whiteboard becomes the plan and the chat-side plan is retired | One clear target | Gives up the gateway checkpoint before deciding what protects terminal identities instead |
| **H2 (chosen)** | Build beside the chat-side plan, which stays parked | Nothing is rewritten now; the console was added the same way on 2026-10-16 | Two identity concepts on paper until a later ruling; the "finished" question returns before the Phase 2 → 3 gate |
| **How a session gets its identity (Decision K)** | | | |
| K2 | Written into each project's own Claude files (`CLAUDE.md`, `.claude/`) | No hand-over at start | Pantheon would merge into files Solo and CDF also write; T0 would sit where the identity can reach it |
| **K1 (chosen, with Karl's caveat)** | Pantheon starts every session and hands down T0 from its own store; the rest of the profile is read from the project folder and kept in git | T0 reaches a session only from a place the identity cannot write; the project's own files stay untouched | Only a session Pantheon starts carries an identity; a conversation keeps the T0 it began with |
| **Where the profile lives (Decision L)** | | | |
| L1 | One folder per identity under the user's root; projects hold only their T2 | One copy of the shared parts | A project is not complete by itself; only needed if T1 is shared between projects |
| L3 | The profile lives in the identity's first project | No new folder | Every other project would depend on that first project |
| **L2 (chosen, with Karl's caveat)** | The whole profile inside each project the identity works in; T1 is per project too | A project is complete by itself; the same identity can have different rules in different projects | An approved rule stays in its project: the identity drifts into per-project versions and a fix is repeated |
| **Whether approved rules travel (Decisions J and N)** | | | |
| J3 (chosen 2026-12-19, replaced the same day by L2's caveat) | T1 shared across projects, T2 per project | One approved rule set per identity | Karl: "I may want chatty in one project and answer only in another" |
| N2 | Two shelves: project rules in the project, everywhere rules in a folder under the user's root | Both scopes exist | More to build and to explain in the first version |
| N3 | Per project, plus an offer to copy at each T1 approval | Less repeated work | One more question at every approval; the copies still go separate ways afterwards |
| **N1 (chosen)** | Per project only in the first version; "two shelves" and a copy offer go to the backlog | Simplest; N2 can be added later without rework because it only adds a second place to read rules from | A fix is repeated in each project until then |
| **What protects T0** | | | |
| An operating-system lock as the main protection | An immutable flag on the T0 file | Familiar | The identity runs as the same account and can clear a user-level flag; a flag that needs an administrator contradicts Karl's "not admin" ruling |
| **Placement (chosen)** | T0 lives in Pantheon's store, is approved inside the passphrase window and is staged afresh at every start; the lock is an extra on the staged copy | The identity has no path to the approved text or to the approval | The staged copy and Claude Code's own session files are on the machine under the same account; re-staging bounds what tampering can achieve |
| **When a T0 change takes effect** | | | |
| `--system-prompt-snapshot off` | The instructions are rendered fresh on every request | A reopened conversation picks up a changed T0 | The whole prompt is rendered on every request |
| **The default kept (chosen)** | A conversation keeps the instructions it began with | Claude Code's default; nothing extra per request | A changed T0 binds only conversations that begin later; Pantheon says so at reopen and offers a new conversation |
| **Profile in the project's repository or apart from it** | | | |
| In the project's repository | One repository per project | Nothing extra to create | Rules would follow the checked-out branch; every free T2 edit would meet the project's commit checks |
| **Own repository per identity folder (chosen)** | `Identity/<identity>/` is its own git repository; Pantheon commits each change; the project's repository ignores `Identity/` | Rules do not change with a branch switch; a copy to another project brings its history | One more repository per identity and project |
| **How text is sent to a session** | | | |
| Typing into the terminal only | As today | No new send path | The keyboard lands in the terminal while reading; nowhere to compose |
| **A separate input box with Send, the terminal stays live (chosen)** | A session-level box under Submit's rules; keys still go to the session while the view is at the latest line | A terminal that can be scrolled and read; menus are still answered by key | A new send path that must carry every check of Submit (TM-031) |
| **Where templates are kept** | | | |
| Gitea | A household-hosted repository | Reader code exists in `src/gitea/` | That reader is not connected in `src/server.ts` and the VM has no Gitea entry |
| **A private GitHub repository (chosen)** | Read from the server with a read-only credential kept as a secret file on the VM | Where Pantheon's own code is mastered | Nothing in the control plane reads GitHub yet: the reader is part of slice 2 |

## Decision

Build identities for terminal sessions as the approved design describes, for one user (G1), beside the parked
chat-side plan (H2), for Claude Code sessions on dev machines over SSH and tmux.

- **Hand-over (K1).** Pantheon starts every session that carries an identity. It hands down the approved T0 from its
  own store and the settings it generates; the start script on the machine reads the rest of the profile from the
  project folder. Profile text never passes through, and is never stored on, the Pantheon server.
- **Profiles per project (L2, N1).** A project is one folder on one machine in the layout
  `AI_Users/<system user>/<AI system>/<project>`. An identity's whole profile (role file, T1, T2, skills, memory
  pointer) lives in `Identity/<identity>/` inside each project it works in, as its own git repository. T1 and T2 are
  per project. Between projects an identity carries its T0 (through its template), its memory (by ID) and a copy of
  its profile taken from the project the operator picks.
- **Two kinds of record.** Pantheon's record, on the Pantheon server, decides which template (and so which T0) and
  which memory an identity has, and holds assignments, sessions, audit rows and the memory register; every record
  carries its owner. The folders master the content of a profile and the free part of a project card. The generated
  heads of `identity.md`, `memory.md` and `Project.md` are views of the record: if one disagrees at a session start,
  the start is refused and the field is named.
- **T0.** One approved T0 per template. The operator approves it inside the passphrase window Submit already uses;
  a change in the template repository has no effect until then. T0 is staged afresh at every start (a user-level
  immutable flag where the account can set it, a read-only file elsewhere).
- **Tiers, enforced by the application.** Claude Code's permission rules close the staged T0 and other identities'
  folders to edits, ask the operator before an edit to T1, the role file, the skills or the memory pointer, and allow
  edits to T2. The order of authority is T0, then the operator's global rules and the project's own rules, then T1,
  then T2; it is stated to the session and followed by the model. The harness adds no enforcement of its own for
  terminal identities (Karl, 2026-12-19); modules the user installs (Solo Orchestrator, the CDF guardrails) may add
  theirs.
- **Sessions.** One session per identity and project, holding every conversation started in it, `/clear` included.
  A session is reopened with `--resume <conversation ID>`; only IDs Pantheon minted, or saw in the tmux session it
  started for that identity and project, can be resumed under that identity. An identity and its T0 are fixed when a
  conversation starts.
- **Memory.** One store per identity, the same in every project, added beside the account's shared `dev-memory`;
  every memory names its project (by instruction in the first version). A general identity has no personal name,
  stays in its project and still has a unique memory ID. The memory register keeps, per project, each identity's
  memory ID and store, also after the identity or the project is retired.
- **Sub-identities.** A sub-identity is a separate run, never a swap inside a running conversation. A call started
  by the AI needs the operator's approval every time; depth 1; a time limit; a called run advises, writes into
  `Artifacts/` and its own T2 and changes nothing else.
- **Templates.** A private GitHub repository, one folder per template (`T0.md`, `T1/`, `T2/`, `identity.md`,
  `skills/`). The first six follow the roles of Solo Orchestrator's evaluation prompts; their texts are drafted from
  the Alden identity documents and edited by Karl.
- **The page.** Built onto the Console page: machines in the top bar, a session list naming project and identity, a
  terminal that scrolls back with a text position label and "↓ Latest", and a separate input box with Send under
  Submit's rules. With the view at the latest line every key still goes to the session.
- **Files in and out.** Upload and download go over the SSH path Pantheon already has; no other service is added.
- **What Pantheon never writes:** a project's `CLAUDE.md`, its `.claude/` folder, anything Solo or CDF installed, and
  the account's home configuration.
- **Build order.** Eight slices (design §11.1), one Build Loop each, UAT after every second slice. The migration of
  the existing project folders is a separate plan with its own approval, after slices 1 to 4 are in use.

**Two binding shapes of ADR-0010 are narrowed (Karl, 2026-12-20).**

- "Nothing installed on dev machines" becomes: every file Pantheon writes on a dev machine lives inside the user's
  `AI_Users` folder (projects, cards, the directory file, its runtime folder and the call command). Services an
  identity needs, such as a memory store, may be installed on a dev machine. Pantheon installs none in the first
  version and writes nothing into the account's home configuration.
- "Nothing a session wrote is ever sent back into a session" keeps governing everything Pantheon relays. The named
  exception: identities reside in the user's project folders, so an identity's own profile in its own project, and a
  profile the operator copies between projects, are read into that identity's later sessions on the machine.

## Rejected Alternatives

- **Full multi-user now (G2), or one user with no provisions (G3):** the wall between people has to be a machine
  account per person, and the other users cannot be described yet; with no provisions, adding people later would
  rework stored data and move folders again.
- **Retiring the chat-side plan (H1):** it would give up the gateway checkpoint before anything replaces it.
- **Identity written into the project's own Claude files (K2):** a merge into files Solo and CDF own, and T0 within
  the identity's reach.
- **One profile folder per identity (L1), or the profile in the first project (L3):** Karl chose a project that is
  complete by itself and rules that may differ between projects.
- **Shared T1 (J3), two shelves (N2), a copy offer (N3):** not in the first version; N2 remains possible later.
- **An operating-system lock as T0's main protection:** one account, so the identity can open what the user can.
- **Fresh instructions on every request:** the cost of rendering the whole prompt each time; the default was kept.
- **The profile inside the project's repository:** rules would follow branches and meet the project's commit checks.
- **Typing into the terminal only:** Karl chose the box in the mockup, and on 2026-12-22 kept direct keys as well.
- **Templates on Gitea:** Karl chose GitHub.
- **Dropped early:** a full copy with sharing kept in step by Pantheon; identities packaged as plugins; a per-user
  Claude configuration folder (with G1 the later wall is a machine account each, and every account has its own).

## Consequences

- **New MVP scope** (PRODUCT_MANIFESTO §5 amendment 2026-12-22): the eight slices are above the cutline. The
  chat-side "new-identity provisioning" item stays below it. The Will-Not-Have list is unchanged.
- **ADR-0010 is narrowed in the two shapes above and stands otherwise.** Submit's rules now also govern the session
  input box.
- **Where the boundary is.** For terminal identities the boundary is Claude Code's permission system plus optional
  modules, not the gateway; CC3 keeps governing the chat side. Accepted residual: TM-028.
- **Threat model:** TM-028 to TM-034 are added to Bible §4 as planned controls with provisional severities; each
  slice's security audit confirms or changes them.
- **Data model:** DM-7 in Bible §5 — Pantheon's records carry an owner; the memory register; storage shape is set in
  each slice's plan under the additive-DDL ruling A.
- **Auth:** approving a T0 is a new action inside the passphrase window (Bible §7). The read-only credential for the
  template repository is a new secret file on the VM.
- **Dev machines:** Pantheon now writes files there, inside `AI_Users/<system user>/` only.
- **Karl's global rules:** the line that forbids memory collections other than `dev-memory` has to change before the
  memory slice; that edit is his.
- **Limits accepted with the design:** a reopened conversation keeps the T0 it began with; the project tag on a
  memory is by instruction; a T2 rule is free by design; a session started by hand outside Pantheon has no T0 and no
  identity.
- **Not verified yet** (first tasks of the slices that depend on them, design §4): whether an `Edit(path)` rule also
  stops a shell command from writing that file; how rules passed with `--settings` combine with a project's own
  settings; whether `--append-system-prompt-file` exists as its own option; whether an ask rule on the call command
  prompts as an ask rule on `git push` does; how a folder of skills outside `.claude/skills` is made available to a
  session.
- **Before slice 2:** Karl creates the private templates repository on GitHub.
- **Backlog** (PRODUCT_MANIFESTO §6): local sessions; an installable application; AI systems other than Claude
  Code; a local LLM through Claude Code; Windows dev machines; approved rules travelling between projects; an
  identity or project on more than one machine; a per-project module choice at creation; a profile settings page;
  installing a memory store from Pantheon; buttons for terminal menus; more than one user.
- **Process:** each slice runs the Build Loop (tests first, RED verified, implement, security audit, docs), with UAT
  after every second slice. The mockup Karl reviewed is kept as
  `docs/design/2026-12-20-identity-screens-mockup.html`.

## Follow-up 2026-12-22 (slice 1 built)

The decision above is unchanged. Slice 1 — projects in the layout: list, create, adopt, `Projects.md`, a session
started in a project folder — is built as Feature 17 from the plan
`docs/superpowers/plans/2026-12-22-identity-slice-1-projects.md` (roadmap of all eight slices:
`docs/superpowers/plans/2026-12-22-identities-roadmap.md`). Karl approved the plan as written (X1, 2026-12-22) and
changed none of its nine builder calls, so they stand; he can still correct one, notably where `AI_Users` sits on
Linux-Dev, which is set at the deploy. Interface: `docs/api and interfaces/console-projects.md`. Audit:
`docs/security-audits/identity-slice-1-projects-security-audit.md`.

**The plan's calls, as built:**

1. **P1 — where the root is written.** `profiles.<user>.machines.<machine>.aiUsersRoot` in the console settings file,
   an absolute path; Pantheon does not guess a home folder. The old `machines.<machine>.projectsRoot` stays until the
   migration ends (it also places the shell drawer). `<aiUsersRoot>/Claude` must not equal, contain or lie inside the
   same machine's old root, so no folder is in both lists.
2. **P2 — one profile.** The settings file must hold exactly one profile in this version.
3. **P3 — reach of the name check.** A new name is compared, ignoring capitals, spaces, `_` and `-`, with the picked
   machine's new-layout folders, its old-root folders and Pantheon's records for it. Other machines are not checked.
4. **P4 — record first.** The project's record is written `pending` before the script runs, and a creation that could
   not be confirmed heals at the next listing.
5. **P5 — the first commit.** Made as `Pantheon <pantheon@localhost>` with signing off for that one commit; the
   account's hooks still run; a commit they stop leaves the project created and the page says so.
6. **P6 — Adopt is careful.** It never replaces a `Project.md`, never runs `git init`, never commits, and refuses a
   symbolic link.
7. **P7 — the directory file.** `Projects.md` is rendered on the server, also lists the folders not yet moved from
   the old root, and is cut at 48 KiB. Since the second review a folder of the old root is listed only when every
   part of its path below that root is a listable name; the others are counted in one line (R2-2).
8. **P8 — moved to slice 3.** Telling a project's repository to ignore `Identity/` waits until identity folders exist.
9. **P9 — creating does not start.** A new project appears in the list and is started from there. The old
   "Create project" under the old root still makes the folder and starts a session.

**Where the build departs from the plan's text, or adds to it** (each was a ruling by the builder; Karl corrects any):

1. **A root that is not there yet lists as empty** (the plan: exit 2). Otherwise the first Create on a fresh machine
   could never run, because Create refuses when it cannot list. Exit 2 is kept for something that is not a folder
   where the root should be. Cost: a mistyped root or a disk that is not mounted reads as "no projects".
2. **A `pending` record older than five minutes whose folder shows no card of its own is removed** at a listing, so
   a creation that never completed does not hold its name for ever.
3. **A link is never worked through** — not a project folder, a layout folder, a card, the temporary file or
   `Projects.md` itself — and the card is written under `set -C`, so the shell never replaces a file.
4. **git's environment is cleared before the first commit** (`GIT_DIR` and its relatives, and the author and
   committer variables), so the repository is made inside the project folder and the commit is Pantheon's.
5. **The repository is made before the card is written** (review R1-5), so a creation that stops half-way leaves a
   folder without a card, which the list shows as "not set up" and Adopt completes.
6. **`Projects.md` takes a ready project's row from Pantheon's record, not from its card** (review R1-3): a session
   in a project can rewrite the card. The identity columns therefore read "none yet" and "none" until slice 3 stores
   identities in the record. The one text a card contributes is a purpose line of at most 160 characters.
7. **A `Projects.md` that Pantheon did not write is never replaced** (review R1-4); the page and the log say that the
   directory file is blocked. An empty file of that name is replaced.
8. **Adopt on a folder Pantheon already has a `ready` record for writes the card again for that record** (review
   R1-1): same Project ID, same creation time. That is how a project whose card or folder went missing comes back.
9. **A record is never removed because a listing was empty.** A project whose folder was removed or renamed outside
   Pantheon keeps its name; freeing the name for a new project needs the record removed, which is not a page action
   yet (a "forget this project" action is proposed to Karl for the backlog; it is not in PRODUCT_MANIFESTO §6).
10. **The dialog's keyboard** starts on the dialog and goes once to the form the machine can use (review R1-7); the
    plan kept it in the old form.
11. **Not in this slice, as the plan says:** the New / Existing shape of the dialog, the refusal of a start when a
    card's head disagrees with the record (slices 3 and 4), the identity lines of the card beyond "none yet", the
    `Identity/` exclude line (P8), the migration of existing projects.

**Not verified by this slice:** the four commands over real SSH against the dev machines and GNU userland on
Linux-Dev (the deploy's live check); the dialog in a browser.
