/**
 * Identity slice 1 — the four remote commands behind projects in the AI_Users layout (design §6.1, §7.3; TM-020
 * remote-command surface, TM-034): the scan of `<aiUsersRoot>/Claude`, the creation of a project, the adoption of a
 * folder that is already there, and the write of the generated directory file. The routes
 * (`http/routes/console-projects.ts`) and the directory refresher mint them here, run each once over the existing
 * key-only SSH path and read the records with the two parsers.
 *
 * Security:
 * - Every command is a {@link RemoteCommand} minted by `mintScript` (probe-command.ts): the same absolute-path PATH
 *   prefix and the same QUOTED heredoc into `/bin/sh`, so the login shell expands nothing in the body. Every value
 *   passes its allow-list BEFORE any command text exists — the root and the deepest path the script quotes
 *   `remoteDirProblem` (tmux.ts: absolute, ≤ 512 bytes, no `'`, no `#`, no control or bidirectional-control
 *   character, no `..` segment), a new name {@link assertNewProjectName}, an existing folder's name
 *   `assertProjectName` — and is then single-quoted. Refusals name the rule, never the value.
 * - The card and the directory text exist in a command ONLY as canonical base64 inside the heredoc
 *   (`printf '%s' '<b64>' | base64 -d`): they are never interpolated into shell syntax. POSIX sh has no `pipefail`,
 *   so each is decoded once as a dry run whose exit status is checked before the pipeline that writes the file runs
 *   (the pattern of deliver-command.ts).
 * - Pantheon writes only inside the configured root: `mkdir -p` is used for `<root>/Claude` alone; a project folder
 *   is made by a plain `mkdir`, which refuses anything already there; Adopt refuses a project folder that is a
 *   symbolic link, a `Project.md` present in any form and a layout name that is a link or not a folder — all checked
 *   before anything is made — and the card is written under `set -C`, so the shell itself never replaces a file.
 *   The directory file is written beside its place and renamed onto it; a link in the temporary file's place and a
 *   folder named `Projects.md` are refused, and so is whatever Pantheon did not write there: a link named
 *   `Projects.md`, or a file that is not empty and does not begin with {@link PROJECTS_DIRECTORY_MARKER}, is left as
 *   it is and reported as a foreign file. No `rm`, no `cp`, no `chmod`.
 * - git: the create script alone runs it, and only `init`, `add Project.md` and one `commit` as
 *   `Pantheon <pantheon@localhost>` with signing off for that commit (call P5). The account's own hooks still run;
 *   a commit they stop leaves the project created and reported `uncommitted`. `GIT_DIR` and its relatives are unset
 *   first, so an odd environment cannot place the repository outside the project folder, and so are git's author and
 *   committer variables, so the commit carries Pantheon's name and the time it was made. The repository is made
 *   before the card is written: a folder git could not initialise holds no card and can be adopted. Adopt runs no
 *   git at all.
 * - The scan reads only: `find` on `<root>/Claude` (depth-1 directories, hidden names skipped, links not followed)
 *   and, per folder, existence tests of the layout names and the first {@link CARD_READ_BYTES} bytes of a
 *   `Project.md` that is a regular file and NOT a link — a linked card is never read, so it cannot be used to carry
 *   another file's bytes to the server. Each path travels base64 behind the sentinel, printed by the per-path shell
 *   that `find -exec … {} +` hands the paths to, so a line break in a name can neither split nor forge a record.
 * - Everything a machine reports is `trusted:false`: the scan parser drops and counts a record outside the grammar
 *   and reads a card with the strict head parser; the result parser admits this module's literals only, so machine
 *   text never reaches a `detail`. Stderr is never read.
 * - POSIX `sh` only (bash-3.2-safe; BSD and GNU userland). A missing `base64` exits 126 before anything is read or
 *   written.
 *
 * Record grammars (one record per stdout line; foreign lines around them — login banners, direnv — are ignored):
 *   PANTHEON_AIPROJECT:<path_b64>:<flags>:<card_b64 or ->
 *       `flags` is seven characters from `d` (a folder), `o` (something else, a link included) and `-` (absent), for
 *       `Project.md`, `Identity`, `Project_Files`, `Artifacts`, `Handoff_docs`, `Skills`, `.git`, in that order
 *   PANTHEON_PROJECT:created:committed | created:uncommitted | adopted:ok | written:ok | skipped:no-root
 *   PANTHEON_PROJECT:failed:<detail>   `detail` is one of this module's literals; the parser withholds anything else
 */

import { posix } from "node:path";
import { type RemoteCommand } from "../devmachine/connection.js";
import { remoteDirProblem } from "../devmachine/tmux.js";
import { BASE64_GUARD, ProbeError, mintScript } from "./probe-command.js";
import {
  CARD_MAX_BYTES,
  CARD_READ_BYTES,
  DIRECTORY_MAX_BYTES,
  LAYOUT_FOLDERS,
  PROJECT_CARD_FILE,
  PROJECTS_DIRECTORY_FILE,
  PROJECTS_DIRECTORY_MARKER,
  assertNewProjectName,
  cardPurposeLine,
  parseProjectCardHead,
  type ProjectCardFields
} from "./project-card.js";
import { PROJECT_NAME_RE, assertProjectName } from "./session-command.js";
import { AI_SYSTEM_FOLDER } from "./settings.js";

/** Every scan record starts with this, so shell-profile chatter on stdout is recognisable. */
export const AI_PROJECT_SENTINEL = "PANTHEON_AIPROJECT:";
/** The single result record of the create, adopt and write-directory scripts starts with this. */
export const PROJECT_RESULT_SENTINEL = "PANTHEON_PROJECT:";
/** Output cap of the scan: room for some six hundred projects, each with the head of its card. */
export const SCAN_PROJECTS_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

/** What sits at one of a project's layout names: a real folder, something else (a file, a link), or nothing. */
export type ItemKind = "dir" | "other" | "absent";
type LayoutFolder = (typeof LAYOUT_FOLDERS)[number];

export interface ScannedProject {
  /** The folder's basename. */
  readonly name: string;
  /** The folder's absolute path as the machine reported it (`trusted:false`: the caller checks containment). */
  readonly path: string;
  /** No `Project.md`; one that is not a card of Pantheon's (or could not be read); or the fields of its head. */
  readonly card: "absent" | "unreadable" | ProjectCardFields;
  /** The purpose line of a card of Pantheon's, when its free part offers one. */
  readonly purpose: string | undefined;
  readonly folders: Readonly<Record<LayoutFolder, ItemKind>>;
  readonly git: ItemKind;
}

export interface ProjectScan {
  /** Sorted by name (case-insensitively, then exactly), then by path. */
  readonly projects: readonly ScannedProject[];
  /** Sentinel records that were not a usable project: outside the grammar, a path or name outside its rule, a repeated path. */
  readonly dropped: number;
}

export interface ProjectPlan {
  /** The profile's AI_Users root on the machine. */
  readonly aiUsersRoot: string;
  /** The project folder's name under `<aiUsersRoot>/Claude`. */
  readonly name: string;
  /** Canonical base64 of the card text: at most {@link CARD_MAX_BYTES} decoded bytes. */
  readonly cardB64: string;
}

export type ProjectScriptReport =
  | { readonly outcome: "created"; readonly committed: boolean }
  | { readonly outcome: "adopted" }
  | { readonly outcome: "written" }
  | { readonly outcome: "skipped" }
  /** `detail` is first-party text only. `folderMade`: the create script had made the project folder before it stopped. */
  | { readonly outcome: "failed"; readonly detail: string; readonly folderMade: boolean }
  /** No record came back, so the script may or may not have run to its end. */
  | { readonly outcome: "unconfirmed"; readonly detail: "no_record" };

/** The failure details the scripts write (first-party; the parser admits exactly these). */
const GIT_NOT_FOUND = "git not found";
const ROOT_NOT_WRITABLE = "root not writable";
const FOLDER_EXISTS = "folder exists";
const MKDIR_FAILED = "mkdir failed";
const SUBFOLDERS_FAILED = "subfolders failed";
const CARD_NOT_WRITTEN = "card not written";
const GIT_INIT_FAILED = "git init failed";
const FOLDER_MISSING = "folder missing";
const CARD_EXISTS = "card exists";
const NAME_IN_USE = "name in use";
const WRITE_FAILED = "write failed";
/** What stands in the directory file's place is not Pantheon's: it is left as it is. */
export const FOREIGN_FILE_DETAIL = "foreign file";
const KNOWN_DETAILS: ReadonlySet<string> = new Set([
  GIT_NOT_FOUND, ROOT_NOT_WRITABLE, FOLDER_EXISTS, MKDIR_FAILED, SUBFOLDERS_FAILED, CARD_NOT_WRITTEN, GIT_INIT_FAILED,
  FOLDER_MISSING, CARD_EXISTS, NAME_IN_USE, WRITE_FAILED, FOREIGN_FILE_DETAIL
]);
/** The create script writes these only after it made the project folder. */
const AFTER_FOLDER_DETAILS: ReadonlySet<string> = new Set([SUBFOLDERS_FAILED, CARD_NOT_WRITTEN, GIT_INIT_FAILED]);
const MALFORMED_RECORD_DETAIL = "the project script reported a malformed record";

/** Standard alphabet with canonical padding; a round trip through `Buffer` then rejects non-canonical trailing bits. */
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** The decoded bytes of non-empty canonical base64, or undefined. */
function canonicalBytes(b64: string): Buffer | undefined {
  if (b64 === "" || !BASE64_RE.test(b64)) return undefined;
  const bytes = Buffer.from(b64, "base64");
  return bytes.toString("base64") === b64 ? bytes : undefined;
}

/** The remote-directory allow-list of tmux.ts, refused as a {@link ProbeError} like every other value here. */
function assertDirectory(value: unknown, what: string): string {
  if (typeof value !== "string") throw new ProbeError(`invalid ${what} — expected a string`);
  const problem = remoteDirProblem(value);
  if (problem !== undefined) throw new ProbeError(`invalid ${what} — ${problem}`);
  return value;
}

function assertB64(value: unknown, what: string, maxBytes: number): string {
  const bytes = typeof value === "string" ? canonicalBytes(value) : undefined;
  if (typeof value !== "string" || bytes === undefined) throw new ProbeError(`invalid ${what} — expected canonical base64`);
  if (bytes.length > maxBytes) throw new ProbeError(`invalid ${what} — expected at most ${maxBytes} decoded bytes`);
  return value;
}

/** `<root>/Claude`: the one folder that holds the projects (as `machineAccountFor` builds its `projectsBase`). */
function projectsBase(aiUsersRoot: unknown): { readonly root: string; readonly base: string } {
  const root = assertDirectory(aiUsersRoot, "AI_Users root");
  return { root, base: assertDirectory(posix.join(root, AI_SYSTEM_FOLDER), "AI_Users root") };
}

/** A project's folder for a validated name, once the deepest path a script quotes passed the remote-directory rule (its 512-byte bound). */
function projectDir(aiUsersRoot: unknown, name: string): { readonly base: string; readonly dir: string } {
  const { base } = projectsBase(aiUsersRoot);
  const dir = `${base}/${name}`;
  assertDirectory(`${dir}/Project_Files`, "project path");
  return { base, dir };
}

/** `result <outcome> <value>` writes the one record and exits 0, so every outcome is data and a non-zero exit means the script could not run. */
const RESULT_FUNCTION = String.raw`result() { printf '${PROJECT_RESULT_SENTINEL}%s:%s\n' "$1" "$2"; exit 0; }`;

/** The names a scan record's flags stand for, in order. */
const SCANNED_ITEMS: readonly string[] = [PROJECT_CARD_FILE, ...LAYOUT_FOLDERS, ".git"];

/**
 * The per-folder shell of the scan. Double quotes only — it is single-quoted into `find -exec sh -c`, whose `$d` is a
 * positional argument, never interpolated into syntax. `k` prints one flag: a link is `o` whatever it points to
 * (tested first), a folder `d`, anything else that exists `o`, nothing `-`. The card is read only from a regular
 * file that is not a link, through `head -c`; an empty or unreadable one is sent as `-`.
 */
const EMIT_PROJECT = [
  String.raw`k() { if [ -L "$1" ]; then printf o; elif [ -d "$1" ]; then printf d; elif [ -e "$1" ]; then printf o; else printf "%s" -; fi; }`,
  "for d; do",
  `f=$(${SCANNED_ITEMS.map((item) => `k "$d/${item}"`).join("; ")})`,
  "c=-",
  String.raw`if [ -f "$d/${PROJECT_CARD_FILE}" ] && [ ! -L "$d/${PROJECT_CARD_FILE}" ]; then c=$(head -c ${CARD_READ_BYTES} "$d/${PROJECT_CARD_FILE}" 2>/dev/null | base64 | tr -d "\n"); fi`,
  `[ -n "$c" ] || c=-`,
  String.raw`printf "${AI_PROJECT_SENTINEL}%s:%s:%s\n" "$(printf "%s" "$d" | base64 | tr -d "\n")" "$f" "$c"`,
  "done"
].join("\n");

/**
 * The scan over a validated root. A root that is not there at all is an empty listing — the first Create makes it —
 * and so is a missing `<root>/Claude`; something that is not a folder where the root should be (a file, a dangling
 * link) is exit 2 before any `find`. `find` errors (an unreadable subfolder) only drop that entry — stderr is never
 * read and the script ends with `exit 0`.
 */
function scanScript(root: string, base: string): string {
  return String.raw`export LC_ALL=C
${BASE64_GUARD}
if [ ! -d '${root}' ]; then
  if [ -e '${root}' ] || [ -L '${root}' ]; then echo "projects: root is not a directory" >&2; exit 2; fi
  exit 0
fi
[ -d '${base}' ] || exit 0
find '${base}' -mindepth 1 -maxdepth 1 -type d ! -name '.*' -exec sh -c '${EMIT_PROJECT}' sh {} + 2>/dev/null
exit 0`;
}

/**
 * The scan of one machine's projects. Throws {@link ProbeError} when the root (or `<root>/Claude`) fails the
 * remote-directory rule — before any command text exists (the settings loader applied the same rule).
 */
export function buildScanProjectsCommand(aiUsersRoot: string): RemoteCommand {
  // Template guard, not a plan value: a single quote in the per-folder shell would end its own quoting.
  if (EMIT_PROJECT.includes("'")) throw new ProbeError("scan script would end its own quoting — a template defect");
  const { root, base } = projectsBase(aiUsersRoot);
  return mintScript(scanScript(root, base));
}

/**
 * The create script over validated values. No locale is set: nothing here needs the C locale, and the account's git
 * hooks would inherit it. In order: `git` must be there; `<root>/Claude` (the only `-p`); the project folder must
 * not exist in any form, then a plain `mkdir`; the five folders; `git init` — before the card, so every failure
 * after the folder was made leaves a folder WITHOUT a card, which the list shows as not set up and Adopt completes;
 * the card (dry run, then the write under `set -C`); `git add Project.md` and Pantheon's one commit — a commit (or
 * add) the account's git set-up stops is `created:uncommitted`, never a failure.
 */
function createScript(base: string, dir: string, cardB64: string): string {
  const folders = LAYOUT_FOLDERS.map((folder) => `'${dir}/${folder}'`).join(" ");
  return String.raw`${BASE64_GUARD}
set -C
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_COMMON_DIR GIT_NAMESPACE
unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_AUTHOR_DATE GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL GIT_COMMITTER_DATE
${RESULT_FUNCTION}
command -v git >/dev/null 2>&1 || result failed "${GIT_NOT_FOUND}"
mkdir -p '${base}' 2>/dev/null || result failed "${ROOT_NOT_WRITABLE}"
if [ -e '${dir}' ] || [ -L '${dir}' ]; then result failed "${FOLDER_EXISTS}"; fi
mkdir '${dir}' 2>/dev/null || result failed "${MKDIR_FAILED}"
mkdir ${folders} 2>/dev/null || result failed "${SUBFOLDERS_FAILED}"
cd '${dir}' || result failed "${GIT_INIT_FAILED}"
git init -q >/dev/null 2>&1 || result failed "${GIT_INIT_FAILED}"
card() { printf '%s' '${cardB64}'; }
card | base64 -d >/dev/null 2>&1 || result failed "${CARD_NOT_WRITTEN}"
card | base64 -d > '${dir}/${PROJECT_CARD_FILE}' 2>/dev/null || result failed "${CARD_NOT_WRITTEN}"
git add ${PROJECT_CARD_FILE} >/dev/null 2>&1 || result created uncommitted
git -c user.name=Pantheon -c user.email=pantheon@localhost -c commit.gpgsign=false commit -q -m 'Project created by Pantheon' >/dev/null 2>&1 || result created uncommitted
result created committed`;
}

/**
 * The creation command for one new project. Throws {@link ProbeError} on any value outside its allow-list — before
 * any command text exists; the route turns that into a `failed` outcome.
 */
export function buildCreateProjectCommand(plan: ProjectPlan): RemoteCommand {
  projectsBase(plan.aiUsersRoot);
  const { base, dir } = projectDir(plan.aiUsersRoot, assertNewProjectName(plan.name));
  return mintScript(createScript(base, dir, assertB64(plan.cardB64, "cardB64", CARD_MAX_BYTES)));
}

/**
 * The adopt script over validated values. Every refusal is decided before anything is made: the project folder
 * must be a real folder (not a link); no `Project.md` in any form, a dangling link included; none of the five
 * layout names may be a link or anything but a folder. Then the missing folders are made (plain `mkdir`), then the
 * card is written under `set -C`. No git command.
 */
function adoptScript(dir: string, cardB64: string): string {
  const folders = LAYOUT_FOLDERS.map((folder) => `'${dir}/${folder}'`).join(" ");
  return String.raw`${BASE64_GUARD}
set -C
${RESULT_FUNCTION}
if [ -L '${dir}' ] || [ ! -d '${dir}' ]; then result failed "${FOLDER_MISSING}"; fi
if [ -e '${dir}/${PROJECT_CARD_FILE}' ] || [ -L '${dir}/${PROJECT_CARD_FILE}' ]; then result failed "${CARD_EXISTS}"; fi
taken() { [ -L "$1" ] || { [ -e "$1" ] && [ ! -d "$1" ]; }; }
for p in ${folders}; do
  if taken "$p"; then result failed "${NAME_IN_USE}"; fi
done
card() { printf '%s' '${cardB64}'; }
card | base64 -d >/dev/null 2>&1 || result failed "${CARD_NOT_WRITTEN}"
for p in ${folders}; do
  [ -d "$p" ] || mkdir "$p" 2>/dev/null || result failed "${SUBFOLDERS_FAILED}"
done
card | base64 -d > '${dir}/${PROJECT_CARD_FILE}' 2>/dev/null || result failed "${CARD_NOT_WRITTEN}"
result adopted ok`;
}

/**
 * The adopt command for one folder that is already in `<root>/Claude`. The name takes the rule an existing folder is
 * listed by (`assertProjectName`: spaces and dots allowed). Throws {@link ProbeError} before any command text exists.
 */
export function buildAdoptProjectCommand(plan: ProjectPlan): RemoteCommand {
  projectsBase(plan.aiUsersRoot);
  const { dir } = projectDir(plan.aiUsersRoot, assertProjectName(plan.name));
  return mintScript(adoptScript(dir, assertB64(plan.cardB64, "cardB64", CARD_MAX_BYTES)));
}

/**
 * The write script of the directory file. A root that is not there is `skipped:no-root`: this script never makes the
 * AI_Users folder. The text is decoded into `.Projects.md.tmp` beside its place — refused when a link sits there —
 * and renamed onto `Projects.md`, so a reader never sees half a file; a folder named `Projects.md` is refused, since
 * `mv` would move the file into it. Before anything is written, what stands in the file's place is looked at: a link
 * (never followed), or a file that is not empty and does not begin with {@link PROJECTS_DIRECTORY_MARKER} — read
 * with `head -c`, that many bytes and no more — is not Pantheon's and stays as it is (`failed:foreign file`).
 */
function writeDirectoryScript(root: string, tmp: string, file: string, textB64: string): string {
  return String.raw`${BASE64_GUARD}
${RESULT_FUNCTION}
[ -d '${root}' ] || result skipped no-root
text() { printf '%s' '${textB64}'; }
text | base64 -d >/dev/null 2>&1 || result failed "${WRITE_FAILED}"
if [ -L '${tmp}' ] || [ -d '${file}' ]; then result failed "${WRITE_FAILED}"; fi
if [ -L '${file}' ]; then result failed "${FOREIGN_FILE_DETAIL}"; fi
if [ -s '${file}' ] && [ "$(head -c ${PROJECTS_DIRECTORY_MARKER.length} '${file}' 2>/dev/null)" != '${PROJECTS_DIRECTORY_MARKER}' ]; then result failed "${FOREIGN_FILE_DETAIL}"; fi
text | base64 -d > '${tmp}' 2>/dev/null || result failed "${WRITE_FAILED}"
mv -f '${tmp}' '${file}' 2>/dev/null || result failed "${WRITE_FAILED}"
result written ok`;
}

/**
 * The command that writes `<aiUsersRoot>/Projects.md`. `textB64` is canonical base64 of at most
 * {@link DIRECTORY_MAX_BYTES} decoded bytes. Throws {@link ProbeError} before any command text exists.
 */
export function buildWriteDirectoryCommand(aiUsersRoot: string, textB64: string): RemoteCommand {
  // Template guard, not a plan value: the marker is single-quoted into the script and its length is used as a byte count.
  if (!/^[ -&(-~]+$/.test(PROJECTS_DIRECTORY_MARKER)) throw new ProbeError("directory marker would end its own quoting — a template defect");
  const root = assertDirectory(aiUsersRoot, "AI_Users root");
  const file = posix.join(root, PROJECTS_DIRECTORY_FILE);
  const tmp = assertDirectory(posix.join(root, `.${PROJECTS_DIRECTORY_FILE}.tmp`), "AI_Users root");
  return mintScript(writeDirectoryScript(root, tmp, file, assertB64(textB64, "textB64", DIRECTORY_MAX_BYTES)));
}

/** Fatal: a path that is not well-formed UTF-8 is dropped, never listed with U+FFFD (session-command.ts, triage 18). */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const FLAGS_RE = /^[do-]{7}$/;
const FLAG_KINDS: Readonly<Record<string, ItemKind>> = { d: "dir", o: "other", "-": "absent" };
const stripCr = (line: string): string => (line.endsWith("\r") ? line.slice(0, -1) : line);

/** One record's project, or undefined for anything outside the grammar or a value outside its rule. */
function scannedProject(body: string): ScannedProject | undefined {
  const fields = body.split(":");
  if (fields.length !== 3) return undefined;
  const [pathB64 = "", flags = "", cardField = ""] = fields;
  const pathBytes = canonicalBytes(pathB64);
  if (pathBytes === undefined || !FLAGS_RE.test(flags)) return undefined;
  let path: string;
  try {
    path = STRICT_UTF8.decode(pathBytes);
  } catch {
    return undefined;
  }
  const name = posix.basename(path);
  if (remoteDirProblem(path) !== undefined || !PROJECT_NAME_RE.test(name)) return undefined;
  const kinds = Array.from(flags, (flag): ItemKind => FLAG_KINDS[flag] ?? "absent");
  const cardKind = kinds[0] ?? "absent";

  let card: ScannedProject["card"];
  let purpose: string | undefined;
  if (cardField === "-") {
    card = cardKind === "absent" ? "absent" : "unreadable";
  } else {
    // The script sends card bytes only for a Project.md that is there and is not a folder, and never more than it reads.
    const bytes = canonicalBytes(cardField);
    if (bytes === undefined || bytes.length > CARD_READ_BYTES || cardKind !== "other") return undefined;
    const text = bytes.toString("utf8");
    const head = parseProjectCardHead(text);
    card = head ?? "unreadable";
    purpose = head === undefined ? undefined : cardPurposeLine(text);
  }
  const folders = Object.fromEntries(LAYOUT_FOLDERS.map((folder, i) => [folder, kinds[i + 1] ?? "absent"])) as Record<LayoutFolder, ItemKind>;
  return { name, path, card, purpose, folders, git: kinds[SCANNED_ITEMS.length - 1] ?? "absent" };
}

/** Case-insensitive by name, then exact name, then path — the order `parseListProjectsOutput` gives the old list. */
function byName(a: ScannedProject, b: ScannedProject): number {
  const al = a.name.toLowerCase();
  const bl = b.name.toLowerCase();
  if (al !== bl) return al < bl ? -1 : 1;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/**
 * Never throws. Every `PANTHEON_AIPROJECT:` line of stdout is one folder; a record outside the grammar — not three
 * fields, a path that is not canonical base64 of well-formed UTF-8, flags that are not seven of `d`, `o`, `-`, a
 * card that is not canonical base64 of at most {@link CARD_READ_BYTES} bytes or that contradicts its flag — a path
 * failing the remote-directory rule, a basename failing `PROJECT_NAME_RE` and a second record for one path are
 * dropped and counted. The parser has no root: containment is the caller's. Foreign lines are ignored silently.
 */
export function parseScanProjectsOutput(stdout: string): ProjectScan {
  const projects: ScannedProject[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const raw of stdout.split("\n")) {
    const line = stripCr(raw);
    if (!line.startsWith(AI_PROJECT_SENTINEL)) continue;
    const project = scannedProject(line.slice(AI_PROJECT_SENTINEL.length));
    if (project === undefined || seen.has(project.path)) {
      dropped++;
      continue;
    }
    seen.add(project.path);
    projects.push(project);
  }
  projects.sort(byName);
  return { projects, dropped };
}

const failed = (detail: string, folderMade = false): ProjectScriptReport => ({ outcome: "failed", detail, folderMade });

/** The exits that stop before anything is read or written: 126, a missing tool (the script's guard); 127, no shell. */
const PRE_READ_EXITS: ReadonlySet<number> = new Set([126, 127]);

/**
 * Never throws. The first `PANTHEON_PROJECT:` line of stdout is the report; foreign lines around it are ignored. The
 * record is written last, so no record at all is `unconfirmed` (the folder may have been made) — except an exit by
 * the pre-read tool guard (126/127), which is `failed`. A non-zero exit beside a record is `failed` with a
 * first-party detail, a record outside the grammar is `failed` as malformed, and a `failed` detail outside this
 * module's literals is withheld, so machine text never reaches `detail`.
 */
export function parseProjectScriptOutput(stdout: string, code: number): ProjectScriptReport {
  const line = stdout
    .split("\n")
    .map(stripCr)
    .find((l) => l.startsWith(PROJECT_RESULT_SENTINEL));
  if (line === undefined) return PRE_READ_EXITS.has(code) ? failed("the project script did not report back") : { outcome: "unconfirmed", detail: "no_record" };
  if (code !== 0) return failed(`the project script exited with code ${code}`);
  const body = line.slice(PROJECT_RESULT_SENTINEL.length);
  const sep = body.indexOf(":");
  if (sep < 0) return failed(MALFORMED_RECORD_DETAIL);
  const outcome = body.slice(0, sep);
  const value = body.slice(sep + 1);
  if (outcome === "created" && (value === "committed" || value === "uncommitted")) return { outcome: "created", committed: value === "committed" };
  if (outcome === "adopted" && value === "ok") return { outcome: "adopted" };
  if (outcome === "written" && value === "ok") return { outcome: "written" };
  if (outcome === "skipped" && value === "no-root") return { outcome: "skipped" };
  if (outcome === "failed") {
    return KNOWN_DETAILS.has(value) ? failed(value, AFTER_FOLDER_DETAILS.has(value)) : failed("the project script reported an unrecognised detail");
  }
  return failed(MALFORMED_RECORD_DETAIL);
}
