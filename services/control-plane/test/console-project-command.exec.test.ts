/**
 * Identity slice 1, Task 4 — the four project commands RUN: each minted command is handed to the local `/bin/sh`
 * exactly as sshd would hand it to the account's shell, against a throwaway AI_Users root, and what it reported and
 * what it left on disk are read back. BSD userland on the Mac, GNU userland in CI. A case that needs `git` or
 * `base64` is skipped, with that reason, on a machine without it.
 *
 * git runs with an empty global configuration of its own (`GIT_CONFIG_GLOBAL`) so the developer's settings — a
 * signing key, a hooks path — never decide a result; the cases that are about such settings write them there.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, type TestContext } from "vitest";
import { renderProjectCard, type ProjectCardFields } from "../src/console/project-card.js";
import {
  AI_PROJECT_SENTINEL,
  buildAdoptProjectCommand,
  buildCreateProjectCommand,
  buildScanProjectsCommand,
  buildWriteDirectoryCommand,
  parseProjectScriptOutput,
  parseScanProjectsOutput,
  type ProjectScriptReport
} from "../src/console/project-command.js";

const HAS_GIT = spawnSync("git", ["--version"], { encoding: "utf8" }).status === 0;
const HAS_BASE64 = spawnSync("/bin/sh", ["-c", "command -v base64"], { encoding: "utf8" }).status === 0;
const b64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");

const fieldsFor = (name: string): ProjectCardFields => ({
  name,
  projectId: "3f2c9a4e-8b1d-4c7a-9e5f-0a1b2c3d4e5f",
  aiSystem: "Claude",
  createdAt: "2026-12-22T21:00:00.000Z",
  primaryIdentity: null,
  subIdentities: []
});
const FIELDS = fieldsFor("Project-B");
const CARD_TEXT = renderProjectCard(FIELDS);
const LAYOUT = ["Artifacts", "Handoff_docs", "Identity", "Project_Files", "Skills"];
const ALL_DIRS = { Identity: "dir", Project_Files: "dir", Artifacts: "dir", Handoff_docs: "dir", Skills: "dir" };

/**
 * The folder every case's AI_Users root sits in: a space and each character a shell gives a meaning to. A path that
 * reaches one of the four scripts without its single quotes then changes what the script does, and the case fails
 * (review finding R1-2). The remote-directory rule keeps a single quote, '#', controls and '..' out of a root; every
 * other character is allowed in one.
 */
const HOSTILE_FOLDER = 'AI Users $HOME;`id`&(x)|*?[a]~ "q" \\ é <>!{}=%';

let work = "";
let root = "";
let base = "";
let gitConfig = "";

beforeEach(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), "pantheon-aiproject-")));
  root = join(work, HOSTILE_FOLDER, "karl");
  base = join(root, "Claude");
  gitConfig = join(work, "gitconfig");
  mkdirSync(join(work, "home"));
  writeFileSync(gitConfig, "");
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

/** A small, fixed environment: nothing of the developer's git set-up leaks in. */
const env = (extra: Record<string, string> = {}): Record<string, string> => ({
  PATH: process.env["PATH"] ?? "/usr/bin:/bin",
  HOME: join(work, "home"),
  GIT_CONFIG_GLOBAL: gitConfig,
  GIT_CONFIG_NOSYSTEM: "1",
  ...extra
});

function run(command: string, extra: Record<string, string> = {}): { readonly stdout: string; readonly status: number } {
  const r = spawnSync("/bin/sh", ["-c", command], { env: env(extra), encoding: "utf8" });
  return { stdout: r.stdout, status: r.status ?? -1 };
}

function report(command: string, extra: Record<string, string> = {}): ProjectScriptReport {
  const r = run(command, extra);
  return parseProjectScriptOutput(r.stdout, r.status);
}

const git = (dir: string, ...args: string[]): string => execFileSync("git", ["-C", dir, ...args], { env: env(), encoding: "utf8" });
const gitStatus = (dir: string, ...args: string[]): number => spawnSync("git", ["-C", dir, ...args], { env: env(), encoding: "utf8" }).status ?? -1;
const needs = (ctx: TestContext, tools: { readonly git?: boolean } = {}): void => {
  ctx.skip(!HAS_BASE64, "base64 is not installed on this machine");
  if (tools.git === true) ctx.skip(!HAS_GIT, "git is not installed on this machine");
};
const create = (name = "Project-B", extra: Record<string, string> = {}): ProjectScriptReport =>
  report(buildCreateProjectCommand({ aiUsersRoot: root, name, cardB64: b64(renderProjectCard(fieldsFor(name))) }), extra);
const adopt = (name: string): ProjectScriptReport => report(buildAdoptProjectCommand({ aiUsersRoot: root, name, cardB64: b64(renderProjectCard(fieldsFor(name))) }));
const scan = (): ReturnType<typeof parseScanProjectsOutput> => parseScanProjectsOutput(run(buildScanProjectsCommand(root)).stdout);

describe("create, run", () => {
  it("makes the folder with exactly Project.md, the five folders and .git, and one commit by Pantheon", (ctx) => {
    needs(ctx, { git: true });
    expect(existsSync(root)).toBe(false);
    expect(create()).toEqual({ outcome: "created", committed: true });
    const dir = join(base, "Project-B");
    expect(readdirSync(dir).sort()).toEqual([".git", ...LAYOUT, "Project.md"].sort());
    for (const folder of LAYOUT) expect(readdirSync(join(dir, folder))).toEqual([]);
    expect(readFileSync(join(dir, "Project.md")).equals(Buffer.from(CARD_TEXT, "utf8"))).toBe(true);
    expect(git(dir, "log", "--format=%an <%ae> %s")).toBe("Pantheon <pantheon@localhost> Project created by Pantheon\n");
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(git(dir, "ls-files")).toBe("Project.md\n");
  });

  it("a second create of the same name reports that the folder exists and leaves the first project untouched", (ctx) => {
    needs(ctx, { git: true });
    expect(create()).toEqual({ outcome: "created", committed: true });
    const dir = join(base, "Project-B");
    writeFileSync(join(dir, "Project_Files", "work.txt"), "mine");
    const head = git(dir, "rev-parse", "HEAD");
    expect(create()).toEqual({ outcome: "failed", detail: "folder exists", folderMade: false });
    expect(readFileSync(join(dir, "Project_Files", "work.txt"), "utf8")).toBe("mine");
    expect(git(dir, "rev-parse", "HEAD")).toBe(head);
    expect(git(dir, "log", "--format=%s")).toBe("Project created by Pantheon\n");
  });

  it("an account whose git hook stops every commit still gets its project: created, the first commit not made [Review Focus 5]", (ctx) => {
    needs(ctx, { git: true });
    mkdirSync(join(work, "hooks"));
    writeFileSync(join(work, "hooks", "pre-commit"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(work, "hooks", "pre-commit"), 0o755);
    writeFileSync(gitConfig, `[core]\n\thooksPath = ${join(work, "hooks")}\n`);
    expect(create()).toEqual({ outcome: "created", committed: false });
    const dir = join(base, "Project-B");
    expect(readdirSync(dir).sort()).toEqual([".git", ...LAYOUT, "Project.md"].sort());
    expect(gitStatus(dir, "rev-parse", "--verify", "-q", "HEAD")).not.toBe(0);
    expect(git(dir, "status", "--porcelain")).toBe("A  Project.md\n");
  });

  it("an account that demands signed commits and has no user name still gets Pantheon's first commit [Review Focus 5]", (ctx) => {
    needs(ctx, { git: true });
    writeFileSync(gitConfig, "[commit]\n\tgpgsign = true\n[user]\n\tuseConfigOnly = true\n");
    expect(create()).toEqual({ outcome: "created", committed: true });
    expect(git(join(base, "Project-B"), "log", "--format=%an <%ae> %cn <%ce>")).toBe("Pantheon <pantheon@localhost> Pantheon <pantheon@localhost>\n");
  });

  it("a GIT_DIR or GIT_WORK_TREE in the account's environment does not move the repository out of the project", (ctx) => {
    needs(ctx, { git: true });
    const elsewhere = join(work, "elsewhere.git");
    expect(create("Project-B", { GIT_DIR: elsewhere, GIT_WORK_TREE: work, GIT_INDEX_FILE: join(work, "index") })).toEqual({ outcome: "created", committed: true });
    expect(existsSync(elsewhere)).toBe(false);
    expect(existsSync(join(work, "index"))).toBe(false);
    expect(git(join(base, "Project-B"), "ls-files")).toBe("Project.md\n");
  });

  it("GIT_AUTHOR_* and GIT_COMMITTER_* in the account's environment put no other name or date on Pantheon's commit", (ctx) => {
    needs(ctx, { git: true });
    const other = { NAME: "Someone Else", EMAIL: "someone@example.invalid", DATE: "2001-02-03T04:05:06Z" };
    const extra = Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((who) => Object.entries(other).map(([k, v]) => [`GIT_${who}_${k}`, v])));
    expect(Object.keys(extra)).toHaveLength(6);
    expect(create("Project-B", extra)).toEqual({ outcome: "created", committed: true });
    const log = git(join(base, "Project-B"), "log", "--date=format:%Y", "--format=%an <%ae> %cn <%ce> %ad %cd");
    expect(log).toMatch(/^Pantheon <pantheon@localhost> Pantheon <pantheon@localhost> \d{4} \d{4}\n$/);
    expect(log).not.toContain("2001");
  });

  it("a git that cannot make the repository leaves a folder without a card, and Adopt then sets that folder up", (ctx) => {
    needs(ctx, { git: true });
    writeFileSync(gitConfig, "[core\n"); // a global configuration git cannot read: every git command fails
    expect(create()).toEqual({ outcome: "failed", detail: "git init failed", folderMade: true });
    const dir = join(base, "Project-B");
    expect(readdirSync(dir)).not.toContain("Project.md");
    for (const folder of LAYOUT) expect(readdirSync(dir)).toContain(folder);
    // What the answer tells the operator to do ("adopt it from the list") works: the folder is not set up, not half a project.
    expect(scan().projects.map((p) => [p.name, p.card])).toEqual([["Project-B", "absent"]]);
    expect(adopt("Project-B")).toEqual({ outcome: "adopted" });
    expect(readFileSync(join(dir, "Project.md")).equals(Buffer.from(CARD_TEXT, "utf8"))).toBe(true);
  });

  it("an AI_Users root that cannot be made is reported, and nothing is made", (ctx) => {
    needs(ctx, { git: true });
    writeFileSync(join(work, "blocker"), "a file where a folder is expected");
    const blocked = join(work, "blocker", "karl");
    expect(report(buildCreateProjectCommand({ aiUsersRoot: blocked, name: "Project-B", cardB64: b64(CARD_TEXT) }))).toEqual({
      outcome: "failed",
      detail: "root not writable",
      folderMade: false
    });
    expect(readFileSync(join(work, "blocker"), "utf8")).toBe("a file where a folder is expected");
  });

  it("a dangling link where the project would go counts as a folder that exists, and is left alone", (ctx) => {
    needs(ctx, { git: true });
    mkdirSync(base, { recursive: true });
    symlinkSync(join(work, "nowhere"), join(base, "Project-B"));
    expect(create()).toEqual({ outcome: "failed", detail: "folder exists", folderMade: false });
    expect(lstatSync(join(base, "Project-B")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(work, "nowhere"))).toBe(false);
  });

  it("two projects live side by side, each with its own repository", (ctx) => {
    needs(ctx, { git: true });
    expect(create("Project-A")).toEqual({ outcome: "created", committed: true });
    expect(create("Project-B")).toEqual({ outcome: "created", committed: true });
    expect(readdirSync(base).sort()).toEqual(["Project-A", "Project-B"]);
    expect(readFileSync(join(base, "Project-A", "Project.md"), "utf8")).toContain("# Project-A\n");
  });
});

describe("scan, run", () => {
  it("after a create: one record whose card reads back as the fields that were written", (ctx) => {
    needs(ctx, { git: true });
    create();
    expect(scan()).toEqual({
      projects: [{ name: "Project-B", path: join(base, "Project-B"), card: FIELDS, purpose: undefined, folders: ALL_DIRS, git: "dir" }],
      dropped: 0
    });
  });

  it("lists a folder without a card and one with a hand-written Project.md; skips a hidden folder and a link; a name with a line break forges nothing", (ctx) => {
    needs(ctx);
    mkdirSync(join(base, "plain"), { recursive: true });
    mkdirSync(join(base, "notes"));
    writeFileSync(join(base, "notes", "Project.md"), "# My notes\n\nThings to do.\n");
    mkdirSync(join(base, ".hidden"));
    mkdirSync(join(work, "target"));
    symlinkSync(join(work, "target"), join(base, "linked"));
    mkdirSync(join(base, "bad\nname"));
    mkdirSync(join(base, `evil\n${AI_PROJECT_SENTINEL}L2V0Yw==:ddddddd:-`));
    const out = run(buildScanProjectsCommand(root));
    expect(out.status).toBe(0);
    const result = parseScanProjectsOutput(out.stdout);
    expect(result.projects.map((p) => [p.name, p.card])).toEqual([
      ["notes", "unreadable"],
      ["plain", "absent"]
    ]);
    // The two names with a line break are dropped and counted; their text never becomes a record of its own.
    expect(result.dropped).toBe(2);
    expect(out.stdout.split("\n").filter((l) => l.startsWith(AI_PROJECT_SENTINEL))).toHaveLength(4);
    expect(out.stdout).not.toContain(":ddddddd:");
    expect(result.projects.some((p) => p.path === "/etc")).toBe(false);
  });

  it("a Project.md that is a link to another file is never read: its bytes do not leave the machine", (ctx) => {
    needs(ctx);
    writeFileSync(join(work, "secret.txt"), "TOP-SECRET-KEY-MATERIAL ".repeat(10));
    mkdirSync(join(base, "leaky"), { recursive: true });
    symlinkSync(join(work, "secret.txt"), join(base, "leaky", "Project.md"));
    const out = run(buildScanProjectsCommand(root));
    expect(parseScanProjectsOutput(out.stdout).projects).toEqual([
      expect.objectContaining({ name: "leaky", card: "unreadable", purpose: undefined })
    ]);
    expect(out.stdout).not.toContain(b64("TOP-SECRET-KEY-MATERIAL ".repeat(3)).slice(0, 40));
    expect(out.stdout.trim().endsWith(":o------:-")).toBe(true);
  });

  it("only the first 2048 bytes of a card are sent, and a long free part does not hide the head", (ctx) => {
    needs(ctx);
    mkdirSync(join(base, "Project-B"), { recursive: true });
    writeFileSync(join(base, "Project-B", "Project.md"), `${CARD_TEXT}\n${"x".repeat(10000)}\n`);
    const out = run(buildScanProjectsCommand(root));
    const cardField = out.stdout.trim().split(":").at(-1) ?? "";
    expect(Buffer.from(cardField, "base64").length).toBe(2048);
    expect(parseScanProjectsOutput(out.stdout).projects[0]?.card).toEqual(FIELDS);
  });

  it("each layout name reads as a folder, as something else, or as absent; a linked folder is something else", (ctx) => {
    needs(ctx);
    const dir = join(base, "mixed");
    mkdirSync(join(dir, "Artifacts"), { recursive: true });
    writeFileSync(join(dir, "Identity"), "a file in the way");
    mkdirSync(join(work, "target"));
    symlinkSync(join(work, "target"), join(dir, "Skills"));
    writeFileSync(join(dir, ".git"), "gitdir: /somewhere/else\n");
    expect(scan().projects).toEqual([
      {
        name: "mixed",
        path: dir,
        card: "absent",
        purpose: undefined,
        folders: { Identity: "other", Project_Files: "absent", Artifacts: "dir", Handoff_docs: "absent", Skills: "other" },
        git: "other"
      }
    ]);
  });

  it("a root that is not there yet, and a root without its Claude folder, are empty listings; a root that is a file or a dangling link is exit 2", (ctx) => {
    needs(ctx);
    // Nothing at the configured path: the first Create makes it, so the list before it is empty, not an error.
    expect(run(buildScanProjectsCommand(root))).toEqual({ stdout: "", status: 0 });
    expect(existsSync(root)).toBe(false);
    mkdirSync(root, { recursive: true });
    expect(run(buildScanProjectsCommand(root))).toEqual({ stdout: "", status: 0 });
    mkdirSync(base);
    expect(run(buildScanProjectsCommand(root))).toEqual({ stdout: "", status: 0 });
    // Something that is not a folder sits where the root should be: that is a configuration to fix.
    const fileRoot = join(work, "a-file");
    writeFileSync(fileRoot, "x");
    expect(run(buildScanProjectsCommand(fileRoot))).toEqual({ stdout: "", status: 2 });
    const linkRoot = join(work, "a-link");
    symlinkSync(join(work, "nowhere"), linkRoot);
    expect(run(buildScanProjectsCommand(linkRoot))).toEqual({ stdout: "", status: 2 });
  });

  it("a folder two levels down is not a project", (ctx) => {
    needs(ctx);
    mkdirSync(join(base, "outer", "inner"), { recursive: true });
    expect(scan().projects.map((p) => p.name)).toEqual(["outer"]);
  });
});

describe("adopt, run", () => {
  /** A folder Pantheon did not make: one file, its own git history. */
  function existingRepo(name: string): { readonly dir: string; readonly head: string } {
    const dir = join(base, name);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "main.txt"), "hello\n");
    git(dir, "init", "-q");
    git(dir, "add", "src/main.txt");
    git(dir, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "first");
    return { dir, head: git(dir, "rev-parse", "HEAD") };
  }

  it("adds the card and the five folders to a folder with its own files and history; nothing is moved, nothing is committed", (ctx) => {
    needs(ctx, { git: true });
    const { dir, head } = existingRepo("Existing");
    expect(adopt("Existing")).toEqual({ outcome: "adopted" });
    expect(readdirSync(dir).sort()).toEqual([".git", ...LAYOUT, "Project.md", "src"].sort());
    expect(readFileSync(join(dir, "Project.md"), "utf8")).toBe(renderProjectCard(fieldsFor("Existing")));
    expect(readFileSync(join(dir, "src", "main.txt"), "utf8")).toBe("hello\n");
    expect(git(dir, "rev-parse", "HEAD")).toBe(head);
    expect(git(dir, "status", "--porcelain")).toBe("?? Project.md\n");
  });

  it("a folder that already holds a Project.md is refused, and the file's bytes are unchanged [Review Focus 2]", (ctx) => {
    needs(ctx);
    const dir = join(base, "notes");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "Project.md"), "# My notes\n");
    expect(adopt("notes")).toEqual({ outcome: "failed", detail: "card exists", folderMade: false });
    expect(readFileSync(join(dir, "Project.md"), "utf8")).toBe("# My notes\n");
    expect(readdirSync(dir)).toEqual(["Project.md"]);
  });

  it("a Project.md that is a dangling link counts as a card that exists; nothing is written through it", (ctx) => {
    needs(ctx);
    const dir = join(base, "linked-card");
    mkdirSync(dir, { recursive: true });
    symlinkSync(join(work, "not-there.md"), join(dir, "Project.md"));
    expect(adopt("linked-card")).toEqual({ outcome: "failed", detail: "card exists", folderMade: false });
    expect(existsSync(join(work, "not-there.md"))).toBe(false);
    expect(readdirSync(dir)).toEqual(["Project.md"]);
  });

  it("a file in the way of one layout folder is refused before any of the other four is made", (ctx) => {
    needs(ctx);
    const dir = join(base, "busy");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "Artifacts"), "a file");
    expect(adopt("busy")).toEqual({ outcome: "failed", detail: "name in use", folderMade: false });
    expect(readdirSync(dir)).toEqual(["Artifacts"]);
    expect(readFileSync(join(dir, "Artifacts"), "utf8")).toBe("a file");
  });

  it("a layout name that is a link to a folder elsewhere is in the way too: Pantheon never works through a link", (ctx) => {
    needs(ctx);
    const dir = join(base, "linky");
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(work, "target"));
    symlinkSync(join(work, "target"), join(dir, "Identity"));
    expect(adopt("linky")).toEqual({ outcome: "failed", detail: "name in use", folderMade: false });
    expect(readdirSync(dir)).toEqual(["Identity"]);
    expect(readdirSync(join(work, "target"))).toEqual([]);
  });

  it("a project folder that is itself a link is refused as missing, and its target is untouched", (ctx) => {
    needs(ctx);
    mkdirSync(base, { recursive: true });
    mkdirSync(join(work, "target"));
    symlinkSync(join(work, "target"), join(base, "linked"));
    expect(adopt("linked")).toEqual({ outcome: "failed", detail: "folder missing", folderMade: false });
    expect(readdirSync(join(work, "target"))).toEqual([]);
  });

  it("a folder that is not there, or is a file, is refused as missing and is not made", (ctx) => {
    needs(ctx);
    mkdirSync(base, { recursive: true });
    expect(adopt("ghost")).toEqual({ outcome: "failed", detail: "folder missing", folderMade: false });
    expect(existsSync(join(base, "ghost"))).toBe(false);
    writeFileSync(join(base, "a-file"), "x");
    expect(adopt("a-file")).toEqual({ outcome: "failed", detail: "folder missing", folderMade: false });
  });

  it("keeps the layout folders that are already there, with what is in them, and makes only the missing ones", (ctx) => {
    needs(ctx);
    const dir = join(base, "Half Done 1.2");
    mkdirSync(join(dir, "Artifacts"), { recursive: true });
    writeFileSync(join(dir, "Artifacts", "keep.txt"), "kept");
    expect(adopt("Half Done 1.2")).toEqual({ outcome: "adopted" });
    expect(readdirSync(dir).sort()).toEqual([...LAYOUT, "Project.md"].sort());
    expect(readFileSync(join(dir, "Artifacts", "keep.txt"), "utf8")).toBe("kept");
    expect(scan().projects[0]).toMatchObject({ name: "Half Done 1.2", card: fieldsFor("Half Done 1.2"), folders: ALL_DIRS, git: "absent" });
  });
});

describe("write the directory file, run", () => {
  const TEXT = "<!-- Generated by Pantheon on 2026-12-22T21:00:00.000Z. Do not edit this file: every change is overwritten. -->\n# Projects of karl on Mac-Mini\n\nNo projects yet.\n";
  const write = (text: string): ProjectScriptReport => report(buildWriteDirectoryCommand(root, b64(text)));

  it("writes the file; a second write replaces it; no temporary file is left", (ctx) => {
    needs(ctx);
    mkdirSync(root, { recursive: true });
    expect(write(TEXT)).toEqual({ outcome: "written" });
    expect(readFileSync(join(root, "Projects.md"), "utf8")).toBe(TEXT);
    expect(write(`${TEXT}second\n`)).toEqual({ outcome: "written" });
    expect(readFileSync(join(root, "Projects.md"), "utf8")).toBe(`${TEXT}second\n`);
    expect(readdirSync(root)).toEqual(["Projects.md"]);
  });

  it("a missing root is skipped: the directory file never makes the AI_Users folder", (ctx) => {
    needs(ctx);
    expect(write(TEXT)).toEqual({ outcome: "skipped" });
    expect(existsSync(root)).toBe(false);
  });

  it("a text of the full 48 KiB arrives whole, multi-byte characters included", (ctx) => {
    needs(ctx);
    mkdirSync(root, { recursive: true });
    // Ten characters, thirteen bytes each time round: a quote, a backslash, a dollar and a backquote among them —
    // 3780 rounds and twelve more bytes are the 49,152 the builder admits, to the byte.
    const text = "é—|\\'\"$`x\n".repeat(3780) + "x".repeat(12);
    expect(Buffer.byteLength(text, "utf8")).toBe(49152);
    expect(write(text)).toEqual({ outcome: "written" });
    expect(readFileSync(join(root, "Projects.md"), "utf8")).toBe(text);
  });

  it("a folder named Projects.md is not written into: the write fails and leaves nothing behind", (ctx) => {
    needs(ctx);
    mkdirSync(join(root, "Projects.md"), { recursive: true });
    expect(write(TEXT)).toEqual({ outcome: "failed", detail: "write failed", folderMade: false });
    expect(readdirSync(join(root, "Projects.md"))).toEqual([]);
    expect(readdirSync(root)).toEqual(["Projects.md"]);
  });

  it("a link in the temporary file's place is not written through", (ctx) => {
    needs(ctx);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(work, "victim.txt"), "untouched");
    symlinkSync(join(work, "victim.txt"), join(root, ".Projects.md.tmp"));
    expect(write(TEXT)).toEqual({ outcome: "failed", detail: "write failed", folderMade: false });
    expect(readFileSync(join(work, "victim.txt"), "utf8")).toBe("untouched");
    expect(existsSync(join(root, "Projects.md"))).toBe(false);
  });

  it("a Projects.md that Pantheon did not write is left as it is, and the write says so", (ctx) => {
    needs(ctx);
    mkdirSync(root, { recursive: true });
    const marker = "<!-- Generated by Pantheon";
    // Hand-written notes; the marker further into the first line; the marker on the second line; one line without an end.
    for (const own of ["my own notes, not generated\n", ` ${marker} on a day -->\n`, `# Projects\n${marker} -->\n`, "x"]) {
      writeFileSync(join(root, "Projects.md"), own);
      expect(write(TEXT), JSON.stringify(own)).toEqual({ outcome: "failed", detail: "foreign file", folderMade: false });
      expect(readFileSync(join(root, "Projects.md"), "utf8")).toBe(own);
      expect(readdirSync(root)).toEqual(["Projects.md"]);
    }
  });

  it("an empty Projects.md holds nothing to lose and is replaced", (ctx) => {
    needs(ctx);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "Projects.md"), "");
    expect(write(TEXT)).toEqual({ outcome: "written" });
    expect(readFileSync(join(root, "Projects.md"), "utf8")).toBe(TEXT);
  });

  it("a Projects.md that is a link is not Pantheon's either, whatever it points to: the link stays and its target is not written", (ctx) => {
    needs(ctx);
    mkdirSync(root, { recursive: true });
    // The target starts with Pantheon's own first line: a link is refused before anything behind it is looked at.
    writeFileSync(join(work, "victim.txt"), TEXT);
    symlinkSync(join(work, "victim.txt"), join(root, "Projects.md"));
    expect(write(`${TEXT}second\n`)).toEqual({ outcome: "failed", detail: "foreign file", folderMade: false });
    expect(readFileSync(join(work, "victim.txt"), "utf8")).toBe(TEXT);
    expect(lstatSync(join(root, "Projects.md")).isSymbolicLink()).toBe(true);
    expect(readdirSync(root)).toEqual(["Projects.md"]);
  });

  it("a Projects.md that is a link to a FOLDER is a foreign file too, not a failed write [R2-4]", (ctx) => {
    needs(ctx);
    mkdirSync(root, { recursive: true });
    mkdirSync(join(work, "elsewhere"));
    symlinkSync(join(work, "elsewhere"), join(root, "Projects.md"));
    expect(write(TEXT)).toEqual({ outcome: "failed", detail: "foreign file", folderMade: false });
    expect(lstatSync(join(root, "Projects.md")).isSymbolicLink()).toBe(true);
    expect(readdirSync(join(work, "elsewhere"))).toEqual([]);
    expect(readdirSync(root)).toEqual(["Projects.md"]);
  });
});
