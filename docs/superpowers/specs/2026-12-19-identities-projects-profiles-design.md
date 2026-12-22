# Identities, projects and profiles — design

- **Status:** APPROVED by Karl on 2026-12-22 (Decision Z, option Z1: the design as written), as draft 4: after one
  builder check by a fresh reviewer, his answers of 2026-12-20 and 2026-12-22 and his acceptance of the mockup's
  screens (S1). Nothing in it is built yet; the plan for the first version comes next (§11.1). No question is open
  (§15). Calls made on his behalf: §14.
- **Size:** a project. Two plans follow approval: the first version in slices (§11.1) and the migration of the
  existing project folders (§11.2).
- **Source:** Karl's whiteboard (`Ai identity.jpg`, repository root) and the brainstorm of 2026-12-19. Decision
  record: G1, H2, K1, L2, N1 and his answers of that day — Qdrant `dev-memory`, project `pantheon-harness`, six
  `decision` notes and one `research` note dated 2026-12-19. J3 was chosen and then replaced by L2's caveat.
- **Governance on approval, in the same change as this file:** PRODUCT_MANIFESTO amendment 2026-12-22, ADR-0012,
  APPROVAL_LOG rows, PROJECT_BIBLE §§3, 4, 5, 7 and 9 (§12).

## 1. Intent

Karl, 2026-12-19: the whiteboard "describes the evolution of the Pantheon harness to incorporate selectable AI
identities. This would incorporate the Alden Identity system … to allow a user to login to the server and have
their own profile. That profile would then have its own projects. Each project would in turn have its work and the
identity/sub (callable) identities assigned for that project along with artifacts and supporting documents."

Today the console starts a bare `claude` in a project folder. Who that session is, which rules it follows and what
it remembers come from whatever files happen to be in the folder and in the account's home.

**Outcome:** from Pantheon, Karl creates an identity from a template, gives it a project, and starts or reopens a
terminal session as that identity. The identity has rules in three tiers, a memory of its own that follows it from
project to project, and can call other identities in with Karl's approval. Every session Pantheon starts shows, in
text, which identity is working on which project.

## 2. Scope

### Goals (first version: Claude Code, sessions on dev machines over SSH and tmux, one user)

1. Create a project in the layout `AI_Users/<system user>/<AI system>/<project>` with its folders and a project
   card; adopt a folder that is already there.
2. Keep a generated list of the user's projects, and stop a near-duplicate project name at creation.
3. Read identity templates from a repository; keep the T0 that Karl approved; hand that T0 to every session.
4. Create an identity in a project: fresh from a template, or copied from a project where it already works.
5. Start a session as an identity in a project, and reopen it later.
6. Three rule tiers, enforced with Claude Code's own permission rules: T0 cannot be changed by the identity, a T1
   change asks Karl first, a T2 change is free. A T2 rule can be promoted to T1 inside its project.
7. One memory per identity, the same in every project; each memory names the project it came from.
8. Sub-identities: assign other identities to a project; the primary or Karl can call one; a call started by the
   AI needs Karl's approval.
9. Upload files into a project and download files from it.
10. The session list shows identity and project for every session Pantheon starts. The session's terminal scrolls
    back and returns to the latest line with one button; text is sent from an input box.
11. Three provisions for later users (G1): an owner on every record; the projects root and settings belong to a
    profile, not to a machine; one place answers "who is this user and which machine account do they use".
12. Move the existing project folders into the new layout, keeping their Claude history (own plan, §11.2).

### Non-goals (first version)

- More than one user: accounts, roles, separation between people (G1; Manifesto Will-Not-Have stands).
- "Local" sessions on the computer Pantheon runs on, and an installable application version (backlog).
- AI systems other than Claude Code; a local LLM (backlog; §4 fact 6 shows the path).
- Windows dev machines.
- Approved rules travelling between projects (N1; "two shelves" and a copy offer are on the backlog).
- A project or an identity spanning two machines; copying an identity between machines.
- The chat-side identity plan of the Manifesto: stays parked (H2).
- Enforcement beyond the AI application's own controls (Karl, 2026-12-19: "Identities will be bound by the rules of
  the application … It can also be bound by additional modules such as the Solo Orchestrator and CDF guardrails if
  the user installs them").
- Installing Solo Orchestrator or the CDF guardrails from Pantheon (backlog: a per-project choice at creation).
- A settings page for the profile.

### Anti-goals (a failure even if it works)

- An identity that can change its own T0, move itself onto another template's T0, reach another identity's memory,
  or approve its own T1 change.
- A session started by Pantheon whose identity or project is not shown in text, or is shown by colour alone (CC1).
- Pantheon writing into files that a project, Solo or CDF own (`CLAUDE.md`, `.claude/`), or into the account's home
  configuration.
- Any existing folder changed without Karl's explicit action (Adopt, or the approved migration).
- A secret (key, token, passphrase) in a project folder, a card, the directory file or git.

## 3. Decisions this design implements

| ID | Decision | Source |
|---|---|---|
| G1 | Build for one user now, with the three provisions of goal 11 | Karl, 2026-12-19 |
| H2 | Built beside the parked chat-side identity plan; nothing of that plan is rewritten | Karl, 2026-12-19 |
| K1 | Pantheon starts every session and hands down T0 from its own store; the rest of the profile is read from the folders and kept in git | Karl, 2026-12-19, with his caveat |
| L2 | The whole profile of an identity lives inside each project it works in; T1 is per project too | Karl, 2026-12-19, with his caveat; replaces J3 |
| N1 | Approved rules do not travel between projects in the first version | Karl, 2026-12-19 |
| — | Folders on the dev machine: `AI_Users/<system user>/<AI system>/<project>`; AI system = Claude, Codex or Local_LLM | Karl |
| — | Tiers: T0 immutable to the identity, T1 changed by the identity with the user's approval, T2 changed freely; no T3 | Karl |
| — | T0 is changed by the user through their own login; no administrator | Karl |
| — | A T0 file is immutable by default where that needs no administrator | Karl ("That should be its default state"; "not admin") |
| — | A new project takes a fresh identity or one used before; memories are tagged with the project and an identity reads every memory carrying its ID | Karl |
| — | A sub-identity is called by the primary or by the user; an AI-initiated call needs the user's approval; it has its own folder and memory ID; it may use a different LLM | Karl |
| — | An identity can be primary in one project and a sub-identity in another ("Michelangelo") | Karl |
| — | "Server/local" = where the project runs; server first, local on the backlog | Karl |
| — | Reopen with `--resume`, not `--continue` | Karl |
| — | Existing projects move into the new layout after Karl approves the migration, writes a handoff per project and closes its sessions | Karl |
| — | A generated per-user project list; Solo and CDF are a per-project matter, never forced on a user | Karl's suggestions, adjusted (§7.3, §2) |
| — | Files Pantheon writes on a dev machine live only in the user's folder; services such as a memory store may be installed there; identities reside in the user's project folders | Karl, 2026-12-20 |
| — | `Identity/` is kept in git apart from the project's repository, and Pantheon commits each change to it | Karl, 2026-12-20 |
| — | An identity's memory is added beside the shared `dev-memory` in the first version | Karl, 2026-12-20 |
| — | Order of authority: T0, then the user's global rules and the project's own rules, then T1, then T2 | Karl, 2026-12-20 |
| — | At every session start Pantheon stages T0 afresh from its store, so a copy that was tampered with is reset | Karl, 2026-12-20 |
| — | A called sub-identity advises, writes into `Artifacts/` and its own T2, and changes nothing else | Karl, 2026-12-20 |
| — | The page: the top bar holds machines; input is a separate box with Send; the terminal scrolls and has a button that returns to the latest line | Karl, 2026-12-20, in the mockup |
| — | Identities are general or named; every identity gets a memory profile for the project it is in | Karl, 2026-12-20 |
| S1 | The screens of mockup version 2 are right as shown | Karl, 2026-12-22 |
| — | Templates are saved on GitHub; the first identities are based on Solo Orchestrator's evaluation prompts; their texts are drafted from the Alden identity documents | Karl, 2026-12-22 |
| — | A general identity has no personal name and stays in its project, and still gets a unique memory ID; the memory IDs of each project's identities are tracked so that their memories can be retrieved later | Karl, 2026-12-22 |
| — | The terminal takes direct keyboard input, including the arrow keys used to move through Claude Code's selection lists | Karl, 2026-12-22 |

## 4. Verified facts (2026-12-19)

1. **History and folder moves (tested, Claude Code 2.1.352, throwaway projects).** After a project folder is moved,
   `claude --resume <session ID>` in the new place continues the conversation; `claude --continue` does not. When
   the history folder `~/.claude/projects/<encoded old path>` is renamed to the new encoded path (every
   non-alphanumeric character becomes `-`), `--continue` finds it too. Documentation: resume by ID searches the
   current project first, then every other project on the machine (since 2.1.223).
2. **Session IDs (`claude --help`, documentation).** `--session-id <uuid>` sets the ID of a new conversation; `-r,
   --resume [value]` resumes by ID or name; `-n, --name` sets a display name. `/clear` starts a new conversation
   with a new ID in the same process; the console already treats a changed ID as another session.
3. **The system prompt is recorded per conversation (`claude --help`, `--system-prompt-snapshot`).** By default the
   prompt, "a `--system-prompt` or `--append-system-prompt` included", is recorded on the first request and re-sent
   as-is on every later request and resume "even when a later launch passes different text, until the conversation
   is compacted". `off` is "never record; the prompt is rendered fresh every request".
4. **Permission rules (Claude Code documentation).** `permissions.deny`, `.ask` and `.allow` take rules such as
   `Edit(path)` and `Bash(pattern)`. `Edit(path)` governs every built-in tool that writes files. An ask rule prompts
   the user. `Agent(name)` in `deny` blocks a named built-in helper.
5. **Immutable files.** macOS `chflags uchg`: append, `rm` and `mv` are refused, and the owning account can clear
   the flag (tested). macOS `schg` and Linux `chattr +i` need an administrator (tested; `man chattr`). Windows has
   no such flag; the nearest is a deny entry in the file's access list.
6. **Local LLM (documentation and one probe).** Claude Code can be pointed at a server that serves Anthropic's
   message format on `/v1/messages` (`ANTHROPIC_BASE_URL`). llama.cpp's server has that address; Karl's Alden-1
   server answers there. Anthropic states it does not support Claude Code with non-Claude models; llama.cpp claims
   no exact compatibility. No live trial yet.
7. **File transfer.** The SSH library in use (ssh2 1.17.0) has an SFTP client.
8. **The harness today.** A dev machine is registered with one account and one key. The console's "New session"
   lists the folders of a machine's projects root and starts a detached tmux session running `claude` in one; an
   existing folder name is refused only when it matches exactly; the script runs one `mkdir` and never `git init`.
   The projects root is one path per machine in a settings file read at start-up; there is no settings page. The
   console's reply box and Submit belong to a card; its Claude-session view is a live terminal.
9. **Two binding rules this design touches** (PROJECT_BIBLE, ADR-0010 entry; PRODUCT_MANIFESTO, amendment
   2026-10-16): "nothing installed on dev machines (D9)" and "Nothing a session wrote is ever sent back into a
   session".
10. **Per-project state outside the project.** `~/.claude.json` holds 48 per-project entries keyed by folder path,
    40 of them under `~/Documents/Claude Projects`.
11. **What a session inherits from the account today.** A user-level memory connection (`qdrant`, the shared
    `dev-memory` collection), Karl's global rules file that tells every session to use it, project hooks that expect
    it, and Claude Code's per-folder memory.
12. **Solo and CDF.** Their master copies sit in the account's home (`~/solo-orchestrator`,
    `~/.claude-dev-framework`); each project gets its own copy at set-up. Solo's `init.sh` creates the project
    folder and its git repository itself and takes an existing folder only with `--allow-existing-dir`.

13. **Reading a repository from the server.** `src/gitea/` holds a Gitea client and a file reader. `src/server.ts`
    does not use them, and the VM's settings file has no Gitea entry (checked 2026-12-20). Nothing in the control
    plane reads GitHub; the VM's own checkout is pulled from GitHub with git (checked 2026-12-22).
14. **Solo Orchestrator's evaluation prompts** (`~/solo-orchestrator/evaluation-prompts/`) define six reviewer
    roles: senior software engineer, CIO, IT security, legal counsel, technical user (non-coder) and red team.
15. **Keys in today's terminal.** Every key typed into the console's terminal goes to the session; the mouse wheel
    is passed to tmux when tmux asks for it (`src/http/terminal-client.ts`).

**Not verified yet** (first tasks of the slices that depend on them): whether an `Edit(path)` rule also stops a
shell command from writing that file; how rules passed with `--settings` combine with a project's own settings;
whether `--append-system-prompt-file` exists as its own option (the help names it only inside another option's
text); whether an ask rule on the call command of §7.9 prompts as an ask rule on `git push` does; how a folder of
skills outside `.claude/skills` is made available to a session.

## 5. Concepts

- **User / profile.** The person who signs in, and their settings. One user in the first version. A profile holds,
  per machine, where `AI_Users/<system user>` is.
- **Template.** A folder in the template repository: the T0 text, starting T1 and T2 rules, a role file and a
  folder of skills. The first six follow the roles of Solo Orchestrator's evaluation prompts (§4 fact 14).
- **Identity.** A named instance of a template with a stable ID. The ID is also its memory ID. Its profile is the
  role file, T1, T2 and skills.
- **Project.** One folder on one machine in the layout of §6.1, with a card.
- **Assignment.** An identity working in a project, as **primary** or as **sub-identity**. The project holds its
  own copy of that identity's profile.
- **Session.** One identity working in one project on one machine, started by Pantheon. It holds one or more
  conversations, each with its own ID (§7.6).
- **Memory.** What an identity has stored. One store per identity; every entry names its project.

## 6. Where things live

### 6.1 On the dev machine

```
AI_Users/
  karl/                             one folder per system user
    Projects.md                     generated by Pantheon; not edited by hand
    Claude/                         one folder per AI system
      <project>/                    sessions start here
        Project.md                  the project's card
        Identity/
          <identity>/               the identity's full profile for this project
            identity.md             role file; its head names the identity's ID and template
            T1/                     rules; a change asks Karl first
            T2/                     rules; the identity changes them freely
            skills/
            memory.md               names the memory ID and store; no secrets
        Project_Files/
        Artifacts/
        Handoff_docs/               temporary
        Skills/                     skills the user loaded
```

- Folder names carry no spaces (`Project_Files`, `Handoff_docs`), unlike the whiteboard's labels.
- T0 is in none of these folders.
- Each identity folder is its own small git repository. Pantheon commits every change to a profile there; no
  approval is involved, because nothing but the profile lives in it. The project's repository is told to ignore
  `Identity/` without changing a file the project tracks. So an identity's rules do not change when a session
  switches branch, and a free T2 edit never shows up in the project's own commit checks. Copying an identity to
  another project brings its history.
- A runtime folder inside the user's root and outside every project holds what Pantheon stages for a session
  (§7.5). Nothing in it is a source of truth; it is rewritten at every start.

### 6.2 Two kinds of record

- **Mastered in Pantheon's store, on the Pantheon server, and never overwritten by a scan:** the approved T0 of
  each template; for each identity its ID, its template, and its memory ID and store; which identity is assigned to
  which project, and as what; session records; audit rows. Every record carries its owner (G1).
- **The memory register** is part of that record: for every project, each identity that has worked in it, named
  or general, with its memory ID and store. An entry stays when the identity or the project is retired, so its
  memories can be found again later (Karl, 2026-12-22). The project's card shows the register's lines for that
  project.
- **Mastered in the folders:** the content of a profile (role text, T1, T2, skills) and the free part of a card.
  Pantheon's list of projects is rebuilt by scanning the folders.
- The head of `identity.md`, `memory.md` and the head of `Project.md` are views of Pantheon's record, written by
  Pantheon. If one disagrees with the record when a session starts, the start is refused, the differing field is
  named, and Karl chooses whether to restore it from the record.
- **Why:** if the files decided, one changed line could move an identity onto another template's T0 or into another
  identity's memory.

### 6.3 In the template repository

A private repository on GitHub (Karl, 2026-12-22), one folder per template: `T0.md`, `T1/`, `T2/`, `identity.md`,
`skills/`. Pantheon reads it from the server side with a read-only credential kept on the VM as a secret file.

The first templates are the six roles of Solo Orchestrator's evaluation prompts. Their role files are drafted from
those prompts, and their T0, T1 and T2 from the Alden identity documents. Karl edits the drafts and approves each
T0 in Pantheon.

## 7. Behaviour

### 7.1 Sign-in and profile

Sign-in is unchanged; the whiteboard's "Login" box is the existing sign-in. The profile is the user's entry in the
console settings file, read at start-up as today. The per-machine `projectsRoot` moves under it.

### 7.2 Templates and T0

- Pantheon lists the templates of the repository. A template can be used only when its T0 has an approved version.
- **Approving T0.** Pantheon shows the T0 text, or the removed and added lines against the approved version, and
  Karl approves inside the passphrase window that Submit already uses. The approved text is stored in Pantheon.
- **Changing T0.** Karl edits `T0.md` in the template repository under his own login, then approves the new version
  in Pantheon. No administrator takes part.
- One approved T0 per template. It applies to every identity built from that template.
- **Why the identity cannot change it.** T0 reaches a session only from Pantheon's store. A change in the
  repository has no effect until Karl approves it, and an identity cannot open the passphrase window.

### 7.3 Projects, the card and the directory

- **New project.** Karl picks the machine and a name. Names use letters, digits, `_` and `-`. Pantheon compares the
  name with the user's existing projects, ignoring capitals, spaces, `_` and `-`; on a match it offers to open the
  existing project and creates nothing.
- Pantheon creates the folders of §6.1, runs `git init`, writes `Project.md` and makes the first commit. That is
  the only commit Pantheon ever makes in a project's repository.
- **A folder Pantheon did not create** (a clone, or a project set up by Solo Orchestrator) is listed as "not set
  up". **Adopt** adds the card and the folders it lacks at its top level after Karl confirms. Nothing inside is
  moved or renamed, and Pantheon commits nothing there.
- **`Project.md`** has a generated head (name, project ID, AI system, created, primary identity, sub-identities)
  and a free part for Karl's description.
- **`Projects.md`** in the user's root lists every project: name, AI system, primary identity, sub-identities,
  created, last session, one line of purpose, path. Pantheon regenerates it from the folders and cards when a
  project is created or changed and at sign-in. Its first line says it is generated and that edits are overwritten.
- **During the transition** the old projects root stays beside the new one: projects not yet migrated keep starting
  as they do today.

### 7.4 Identities

- **Fresh.** Karl picks a template with an approved T0 and a name. Pantheon records the identity (ID, template,
  memory ID and store) and creates `Identity/<name>/` from the template's role file, starting T1 and T2 and skills.
- **Used before.** Karl picks an identity and the project to copy it from, on the same machine. A start script
  copies that project's `Identity/<name>/` into the new project on the machine and Pantheon records where it came
  from. The ID and memory stay the same; the rules in the two projects go separate ways from then on (N1).
- **Named or general.** A named identity has a personal name (Michelangelo). A general identity has none and is
  shown by its template's role (Engineer). Both have a unique ID, rules and a memory of their own. Only named
  identities are offered under "used before"; a general identity stays in its project (Karl, 2026-12-22).
- The first identity of a project is its primary. Others are sub-identities.
- An identity belongs to one AI system. In the first version that is Claude Code.

### 7.5 Starting a session ("New")

- Karl picks a project and one of its identities. Pantheon mints the start as it mints today's "New session": every
  value passes an allow-list before any command text exists.
- The start script stages a bundle in the runtime folder and starts a detached tmux session running `claude` in the
  project folder, with a new fixed session ID and a display name of project and identity.
- **What is handed over:** the approved T0; the identity's role file, T1 and T2 as they are in the project at that
  moment; the tier rules of §7.7 as permission settings; the memory connection of §7.8; the identity's skills and
  the project's `Skills/`; the call command for the project's sub-identities (§7.9).
- **What travels from the server:** T0 and the settings Pantheon generates. The profile is read from the project
  folder by the start script on the machine. Its text never passes through, and is never stored on, the Pantheon
  server.
- At every start, new or reopened, T0 is staged afresh from Pantheon's store, so a copy that was tampered with is
  reset to the source (Karl, 2026-12-20). The staged copy carries the user-level immutable flag where the account
  can set it (macOS); on Linux it is a read-only file. The start script lifts it only to stage the next start.
- **What is never touched:** the project's `CLAUDE.md`, its `.claude/` folder, anything Solo or CDF installed, and
  the account's home configuration. They keep loading as they do today.
- **A session without an identity** can still be started, as today. A session started by hand outside Pantheon has
  no T0 and no identity; the console shows both kinds as it does today.

### 7.6 Reopening a session ("Existing")

- Karl picks a project; Pantheon lists its sessions by identity. Reopening one resumes its latest conversation with
  `--resume <conversation ID>` and a freshly staged bundle. Earlier conversations of that session are listed too.
- **`/clear`.** A new conversation after `/clear` runs in the same process and keeps the identity. Pantheon learns
  its ID from the machine, as the console does today, and accepts it for that session only when it appears in the
  tmux session Pantheon started for it.
- **When a T0 or rule change takes effect.** Claude Code keeps the instructions a conversation began with (§4 fact
  3), so a changed T0 binds conversations that begin after Pantheon next starts that session. At reopen Pantheon
  compares the T0 version the conversation began with to the approved one; if they differ it says so in text and
  offers a new conversation. Whether a reopened conversation can take a changed T0 without rebuilding its
  instructions on every message is the first task of slice 4.

### 7.7 Rule tiers in a session

| Tier | Where | What Claude Code is told |
|---|---|---|
| T0 | Pantheon's store, handed over at start | not a file of the project; the staged copy is closed to edits |
| T1 | `Identity/<name>/T1/` | an edit asks Karl first |
| T2 | `Identity/<name>/T2/` | edits are allowed |

- The role file, `skills/` and `memory.md` of the identity are treated like T1: an edit asks Karl first.
- The folders of other identities in the project are closed to edits.
- **Promotion.** Moving a rule from `T2/` to `T1/` is a write into `T1/`, so it asks Karl first.
- A prompt for Karl appears in the console as a "needs you" card, like other prompts.
- **Which instruction wins:** T0; then Karl's global rules and the project's own rules, as today; then T1; then T2
  (Karl, 2026-12-20). Identity rules add to his rules and never override them. The order is stated to the session
  in the handed-over text. Only the permission rules above are enforced by the application; the order itself is
  followed by the model, not enforced.

### 7.8 Memory

- Pantheon's record names each identity's memory ID and where its store is: on the machine, or at an address and
  port. Karl chooses it when he creates the identity.
- A session gets a memory connection bound to that one identity's store. That is what "reads every memory carrying
  its ID" means: its own store, across all its projects.
- Every stored memory names the project. In the first version the identity is instructed to add the project; the
  connection does not add it by itself. Recorded as a limit (§8).
- This memory is added beside the shared `dev-memory` and the per-folder memory that every session of the account
  has today (Karl, 2026-12-20). Karl changes the line of his global rules that forbids other collections.
- A general identity's memory covers its one project. A named identity's memory covers every project it works in.
- Every identity's memory ID is entered in the memory register of its project (§6.2). When a general identity's
  project ends, its memories stay where they are and the register still says where.
- "On this machine" needs a store that is already there; without one it is refused with that reason. Installing a
  store from Pantheon is on the backlog.
- If the store cannot be reached the session still starts, and the start says in text that memory is unavailable.

### 7.9 Sub-identities

- A sub-identity is assigned to a project like any identity (§7.4) and has its own folder, rules and memory ID there.
- **Called by the AI.** The primary's session has one command, "call an identity", with the identity's name and the
  task. Claude Code asks Karl before running it, every time. On approval the sub-identity runs as its own process
  in the same project, with its own T0, profile, tier rules and memory, and its answer goes back to the primary.
- **Called by Karl.** Karl starts an ordinary session as that identity in the project (§7.5).
- A called sub-identity cannot call another identity (depth 1), and its run has a time limit.
- **A called run is not a session Pantheon starts.** The call command keeps a log in the runtime folder; Pantheon
  reads it and shows the run under its primary, marked as reported by the machine.
- A called sub-identity reads the project, uses its own memory, changes its own T2 and writes into `Artifacts/`. It
  does not change project files (Karl, 2026-12-20).
- A different LLM for a sub-identity arrives with the local-LLM work (backlog); the design does not block it,
  because each identity runs as its own process.

### 7.10 Upload and download

- From a project's page Karl uploads a file into a folder of that project, or downloads one from it, over the SSH
  path Pantheon already has to the machine. No FTP or Samba service is added.
- A path outside the project folder is refused. An upload never replaces a file without Karl confirming it. There
  is a size limit, set in the plan. Every transfer writes an audit row.

### 7.11 The page

```
+--------------------------------------------------------------------------------+
| Machine:  [ Mac-Mini ]  [ Linux-Dev ]                               [ + New ]  |
+----------------------+---------------------------------------------------------+
| Sessions       [<<]  |  Project-B · Leonardo   [↑] 12 lines up  [↓ Latest]  [✓] |
|                      |                                                         |
| > Project-B          |  (terminal output; scrolls)                             |
|   Leonardo           |                                                         |
|                      |                                                         |
|   Project-A          |                                                         |
|   Michelangelo       |                                                         |
|                      +---------------------------------------------------------+
| [ Upload / Download ]|  (input box)                                  [ Send ]  |
+----------------------+---------------------------------------------------------+
```

- The page is built onto the existing Console page. The top bar holds machines (Karl, in the mockup); it is the
  console's machine row. The session list names project and identity for each session. The console's Cards view
  stays.
- **The terminal scrolls** back through earlier output. A text label says how far the view is from the end, and
  "↓ Latest" returns to the latest line (Karl, 2026-12-20).
- **Input is a separate box with Send** (Karl, in the mockup). It is a new way to send text, aimed at a session
  where today's reply box is aimed at a card. It follows the rules of today's Submit: the passphrase window, the
  check that the session's input line is empty, the append-only audit rows, and refusal while a menu is on screen.
- **The terminal stays live.** With the view at the latest line, every key typed into the terminal goes to the
  session, as today: the arrow keys, Enter, Esc, Tab and digits that Claude Code's selection lists and prompts use
  (Karl, 2026-12-22). The input box is an addition, not a replacement.
- **While the view is scrolled back** it shows earlier output and sends no keys. "↓ Latest" returns to the live
  terminal.
- The mockup Karl reviewed is committed with this design: `docs/design/2026-12-20-identity-screens-mockup.html`.
- "+ New" opens one dialog: **New** (project, identity, start), **Existing** (project, session), and, until the
  migration ends, today's list of folders under the old projects root.
- Every new control has the four states the Bible requires and is told apart by text and shape, never by colour.

## 8. Security and limits

- **Two existing rules are narrowed** (§12; Karl, 2026-12-20). Pantheon writes files on dev machines, inside the
  user's folder only, and an identity's own rule files are read into its later sessions.
- **The input box is a new send path.** It types into a session on Karl's behalf, so it carries every check of
  today's Submit and its own audit rows (§7.11).
- **The identity and its own rules.** T1 and the role file ask Karl; T2 is free by design. *Limit:* the rules bind
  Claude Code's editing tools. Whether a shell command can still write those files is not verified (§4); with the
  CDF guardrails installed their hook can close it. Accepted under Karl's ruling that identities are bound by the
  application's own controls.
- **Which T0 and which memory.** Decided by Pantheon's record, not by files on the machine (§6.2).
- **T0.** Approved only inside the passphrase window; stored on the Pantheon server; handed over at every start.
  *Limit:* the staged copy and Claude Code's own session files are on the dev machine under the same account as the
  identity. Rewriting the bundle at every start bounds what tampering with the copy can achieve.
- **Profiles are instructions.** A rule or skill copied from another project is read as instructions by the next
  session. Only Karl copies an identity between projects, and Pantheon shows what it copies.
- **Memory.** Recalled memories are untrusted content. Each identity's own store is separate from the others'.
  Every identity also shares the account's `dev-memory`, which stays beside it by Karl's decision. The project tag
  is by instruction only.
- **Sub-identity calls.** Each needs Karl's approval; depth 1; a called run has a time limit and a fixed set of
  things it may do, because it cannot ask Karl anything while it runs.
- **Commands and paths.** Every value that reaches a remote command passes an allow-list first, as in the existing
  new-session flow. Names from a machine are shown as text and never trusted (`trusted:false`).
- **Resume.** Only conversation IDs Pantheon minted, or saw in a tmux session it started for that identity and
  project, can be resumed under that identity.
- **One account.** Until people have separate machine accounts, the owner label is bookkeeping, not a wall. Nobody
  else is given a login.

## 9. Failure handling (fail closed, in text)

- No approved T0 for the template → no session starts: "T0 of template ‹name› is not approved".
- The template repository cannot be reached → the stored approved T0 is used; creating a fresh identity is refused.
- `Identity/<name>/` missing or incomplete → refused, naming the missing part. Nothing is repaired silently.
- A generated head disagrees with Pantheon's record → refused, naming the field (§6.2).
- Project name matches an existing one → nothing is created; the existing project is offered.
- Memory store unreachable → the session starts; the start line says memory is unavailable.
- A resume whose conversation ID is unknown to Claude Code → refused with that reason; a new session is offered.
- Upload outside the project, over the limit or onto an existing file → refused, or held for confirmation.

## 10. Provisions for later users (G1)

- Every record in Pantheon's store has an owner; today it is always Karl.
- The projects root is a setting of (profile, machine), in the settings file.
- One function answers "which machine account and key does this user use on this machine". Today it returns the
  machine's registered account.

Not built: accounts, roles, an account per person on each machine, per-person console views.

## 11. Build order

### 11.1 The first version, in slices (each is one Build Loop; UAT after every second one)

1. **Projects in the new layout.** The profile entry and `AI_Users` root, project creation, Adopt, `Project.md`,
   `Projects.md`, the name check, owner fields. The old projects root keeps working beside it.
2. **Templates and T0.** A reader for the private GitHub repository with a read-only credential; read templates;
   approve T0 inside the passphrase window; store the approved version. The six first templates are written beside
   this slice as content, not code.
3. **Identities.** Create fresh from a template; copy from another project; the record of §6.2 and its check.
4. **Sessions as an identity.** Start with the handed-over bundle and tier rules; sessions and their conversations
   (`/clear`); reopen with `--resume`; the session list names project and identity.
5. **The session pane.** Scrolling back, the position label and "↓ Latest"; the input box as a new send path.
6. **Memory.** The per-identity connection, the project instruction and the memory register.
7. **Sub-identity calls.** Staged bundles, the call command, approval, the called run and its log.
8. **Upload and download.**

The other page changes of §7.11 arrive with the slice that needs them (1, 4 and 8).

### 11.2 The migration of existing projects (own plan, own approval)

- Preconditions: slices 1 to 4 are in use; Karl has approved the migration plan, written a handoff for each
  project and closed its sessions.
- Per project: move the folder to `AI_Users/karl/Claude/<name>`; rename its history folder (§4 fact 1); re-key its
  entry in `~/.claude.json`; repair what else remembers the old path (virtual environments, git worktrees,
  scheduled jobs, absolute paths in local settings); Adopt it; check `--resume`; keep a way back.
- One low-risk project first. `pantheon-harness` last, from outside its own sessions.
- An existing repository keeps its inner layout; Adopt adds the new folders at its top level.

## 12. Governance changes on approval

- **PRODUCT_MANIFESTO, amendment 2026-12-22:** terminal identities, projects and the profile provisions are promoted
  above the cutline as this design. The chat-side "new-identity provisioning" item stays below it. Recorded
  rulings: one operator stands (G1); the chat-side plan stays parked (H2); terminal identities are bound by the AI
  application's own controls and optional modules, while gateway enforcement (CC3) continues to govern the chat
  side; an identity is fixed when a conversation starts, and a sub-identity is a separate run, not a swap.
- **Two binding rules narrowed in that amendment and in ADR-0012 (Karl, 2026-12-20):**
  - "Nothing installed on dev machines" becomes: every file Pantheon writes on a dev machine lives inside the
    user's `AI_Users` folder (projects, cards, the directory, its runtime folder and the call command). Services an
    identity needs, such as a memory store, may be installed on a dev machine. Pantheon installs none in the first
    version and writes nothing into the account's home configuration.
  - "Nothing a session wrote is ever sent back into a session" keeps governing everything Pantheon relays. The
    named exception: identities reside in the user's project folders, so an identity's own profile in its own
    project, and a profile Karl copies between projects, are read into that identity's later sessions on the
    machine. They are never stored on the Pantheon server.
- **Backlog entries:** local sessions; installable application; other AI systems; a local LLM through Claude Code;
  Windows; approved rules travelling between projects; an identity or project on more than one machine; a
  per-project module choice at creation; a profile settings page; installing a memory store from Pantheon; buttons
  for terminal menus; a configurable install location for Solo and CDF (their own projects); more than one user.
- **The mockup** Karl reviewed is committed as `docs/design/2026-12-20-identity-screens-mockup.html`.
- **ADR-0012:** identities as per-project profiles with T0 handed down by Pantheon (K1, L2, N1), with the options
  of §13.
- **APPROVAL_LOG:** rows for G1, H2, K1, L2, N1, S1 and the rulings of §3, with their dates.
- **PROJECT_BIBLE:** §3 (ADR-0012), §4 (threat rows for §8), §5 (the records of §6.2), §7 (T0 approval as a
  passphrase-window action), §9 (the page of §7.11).

## 13. Approaches considered

- **One user now or many from the start (G).** Many from the start was rejected: the wall between people has to be
  a machine account per person, and the other users cannot be described yet. G1 builds in the three things that
  are expensive to add later.
- **Replace the chat-side plan or build beside it (H).** Beside (H2), as the console was added in October.
- **How a session gets its identity (K).** Written into each project's Claude files (K2) was rejected: Pantheon
  would have to merge into files Solo and CDF also write, and T0 would sit where the identity can reach it. K1 hands
  T0 over at start and reads the rest from the folders.
- **Where the profile lives (L).** One folder per identity under the user's root (L1) keeps one copy of the shared
  parts; Karl chose the whole profile inside each project (L2) so that a project is complete by itself and the same
  identity can have different rules in different projects.
- **Whether approved rules travel (J, N).** J3 shared T1 across projects; L2's caveat replaced it. N1 keeps
  everything per project in the first version. "Two shelves" (project rules and everywhere rules) can be added later
  without rework, because it only adds a second place to read rules from.
- **Protecting T0.** An operating-system lock was rejected as the main protection: a lock the user can open without
  an administrator, the identity can open too, because both use one account. T0 is protected by where it lives; the
  lock is an extra on the staged copy.
- **When a T0 change takes effect.** Re-sending the instructions on every message (`--system-prompt-snapshot off`)
  would let a reopened conversation pick up a change, at the cost of rendering the whole prompt on every request.
  The default was kept: a conversation keeps what it began with.
- **The profile in the project's repository or apart from it.** In the project's repository, an identity's rules
  would follow the checked-out branch and every free edit would meet the project's commit checks. Karl agreed to a
  repository of its own for each identity folder.
- **Typing into the terminal or a separate input box.** Karl chose the box. It costs a new send path with Submit's
  checks; it gains a terminal that can be scrolled and read without the keyboard landing in it.
- **Templates on Gitea or on GitHub.** Gitea has reader code in the repository that is not connected; GitHub has
  none. Karl chose GitHub, where Pantheon's own code is mastered.
- **Dropped early:** a full copy with sharing kept in step by Pantheon; identities packaged as plugins; a per-user
  Claude configuration folder (with G1 the later wall is a machine account each, and every account has its own).

## 14. Calls made on Karl's behalf (correct any)

1. Folder names without spaces (`Project_Files`, `Handoff_docs`).
2. Two kinds of record (§6.2): which template and memory an identity has is decided by Pantheon's record; profile
   content is mastered in the folders.
3. One approved T0 per template, applying to every identity built from it (§7.2).
4. The role file, skills and memory pointer of an identity are protected like T1 (§7.7).
5. The profile is read on the machine and never passes through the Pantheon server (§7.5).
6. One session per identity and project, holding every conversation started in it, `/clear` included (§7.6).
7. A project is one folder on one machine, and an identity is copied only within one machine, in the first version.
8. A folder Pantheon did not create is listed as "not set up" and can be adopted; an existing repository keeps its
   inner layout (§7.3, §11.2).
9. Today's start keeps working: a session without an identity, and projects under the old root until migrated.
10. Pantheon makes only the first commit of a project it creates (§7.3).
11. A called sub-identity cannot call further identities, its run has a time limit, and it is shown from what the
    machine reports (§7.9).
12. The project tag on memories is by instruction in the first version (§7.8).
13. The page is built onto the existing Console page; the Cards view stays (§7.11).
14. Sessions start in the project folder itself, so a project's own `CLAUDE.md` and guardrails keep working.
15. The profile is an entry in the settings file; no settings page (§7.1).
16. `AI_Users` sits in the home folder of the machine's account unless the profile says otherwise.
17. Upload and download go over the existing SSH path, with a size limit set in the plan (§7.10).
18. The slice order of §11.1, and the migration only after slices 1 to 4 are in use.
19. Each identity folder is its own repository, and a copy to another project brings its history (§6.1).
20. While the view is scrolled back, the pane shows earlier output and sends no keys (§7.11).
21. The input box follows the rules of today's Submit (§7.11).
22. Pantheon installs no service in the first version, although the narrowed rule allows it (§7.8, §12).
23. At reopen, a difference between the conversation's T0 version and the approved one is shown in text (§7.6).
24. The reviewed mockup is committed with the design (§12).
25. How Pantheon reads the GitHub repository (GitHub's interface or a read-only copy on the VM) is left to the
    builder. Karl creates the private repository before slice 2.
26. The memory register lives in Pantheon's record and is shown on the project's card (§6.2).
27. Six first templates, one per role of Solo Orchestrator's evaluation prompts (§6.3).

## 15. Open questions for Karl

None is open. The nine questions of draft 2 and the three of draft 3 were answered on 2026-12-20 and 2026-12-22
and are worked in (§3).

One limit to know (§7.6): a conversation that is reopened keeps the T0 it began with; a changed T0 reaches it only
in a new conversation, and Pantheon says so when you reopen it.

To settle later, not needed for approval: which slices make a "working MVP"; the upload size limit; the name of the
templates repository on GitHub.
