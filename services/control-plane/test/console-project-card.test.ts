/**
 * Identity slice 1, Task 2 — project names and their comparison key, the project card (`Project.md`) with its strict
 * head parser, and the text of the generated directory file (`Projects.md`). Pure string code: every expectation
 * here is a hand-written literal.
 */

import { describe, it, expect } from "vitest";
import {
  assertNewProjectName,
  cardPurposeLine,
  CARD_MAX_BYTES,
  CARD_READ_BYTES,
  DIRECTORY_MAX_BYTES,
  LAYOUT_FOLDERS,
  NEW_PROJECT_NAME_RE,
  parseProjectCardHead,
  PROJECT_CARD_FILE,
  PROJECTS_DIRECTORY_FILE,
  projectNameKey,
  PURPOSE_MAX_CHARS,
  renderProjectCard,
  renderProjectsDirectory,
  type DirectoryEntry,
  type DirectoryInput,
  type ProjectCardFields
} from "../src/console/project-card.js";
import { ProbeError } from "../src/console/probe-command.js";

const MARKER = '<!-- pantheon:project v1 · Pantheon writes the lines down to "pantheon:end"; a change made there is overwritten -->';
const PROJECT_ID = "3f2c9a4e-8b1d-4c7a-9e5f-0a1b2c3d4e5f";
const PLACEHOLDER = "Write what this project is for under this line. Pantheon never changes this part.";

const FIELDS: ProjectCardFields = {
  name: "Project-B",
  projectId: PROJECT_ID,
  aiSystem: "Claude",
  createdAt: "2026-12-22T21:00:00.000Z",
  primaryIdentity: null,
  subIdentities: []
};

/** The card for {@link FIELDS}, written out by hand (the plan's block, LF line ends, one final line end). */
const CARD = [
  MARKER,
  "# Project-B",
  "",
  `- Project ID: ${PROJECT_ID}`,
  "- AI system: Claude",
  "- Created: 2026-12-22T21:00:00.000Z",
  "- Primary identity: none yet",
  "- Sub-identities: none",
  "<!-- pantheon:end -->",
  "",
  "## About this project",
  "",
  PLACEHOLDER,
  ""
].join("\n");

/** The nine head lines of {@link CARD} with one of them replaced. */
const headWith = (index: number, line: string): string => {
  const lines = CARD.split("\n");
  lines[index] = line;
  return lines.join("\n");
};

describe("project names", () => {
  it("the constants name the layout exactly", () => {
    expect([...LAYOUT_FOLDERS]).toEqual(["Identity", "Project_Files", "Artifacts", "Handoff_docs", "Skills"]);
    expect(PROJECT_CARD_FILE).toBe("Project.md");
    expect(PROJECTS_DIRECTORY_FILE).toBe("Projects.md");
    expect([CARD_READ_BYTES, CARD_MAX_BYTES, DIRECTORY_MAX_BYTES, PURPOSE_MAX_CHARS]).toEqual([2048, 4096, 49152, 160]);
  });

  it.each([["Game_shelf"], ["game-Shelf"], ["Game Shelf"], ["GAMESHELF"], ["g a_m-e shelf"]])("the key of %j is gameshelf: capitals, spaces, '_' and '-' do not tell two names apart", (name) => {
    expect(projectNameKey(name)).toBe("gameshelf");
  });

  it("a dot is part of the key: game.shelf is another name", () => {
    expect(projectNameKey("game.shelf")).toBe("game.shelf");
    expect(projectNameKey("Game.Shelf")).toBe("game.shelf");
  });

  it.each([["Project-B"], ["a"], ["9lives"], ["my_app"], ["A".repeat(64)]])("assertNewProjectName accepts %j and returns it", (name) => {
    expect(assertNewProjectName(name)).toBe(name);
    expect(NEW_PROJECT_NAME_RE.test(name)).toBe(true);
  });

  it.each([[""], ["my app"], ["a.b"], [".x"], ["-x"], ["_x"], ["a/b"], ["A".repeat(65)], [42], [null], [undefined], ["name\n"], ["café"]])(
    "assertNewProjectName refuses %j with the rule, never the value",
    (value) => {
      let thrown: unknown;
      try {
        assertNewProjectName(value);
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(ProbeError);
      expect((thrown as Error).message).toBe("invalid project name — expected 1–64 letters, digits, '_' or '-', starting with a letter or digit");
    }
  );
});

describe("the project card (Project.md)", () => {
  it("renders the plan's block byte for byte", () => {
    expect(renderProjectCard(FIELDS)).toBe(CARD);
  });

  it("renders a primary identity and sub-identities by name", () => {
    const text = renderProjectCard({ ...FIELDS, primaryIdentity: "Leonardo", subIdentities: ["Michelangelo", "IT Security"] });
    expect(text.split("\n").slice(6, 8)).toEqual(["- Primary identity: Leonardo", "- Sub-identities: Michelangelo, IT Security"]);
  });

  it("the head parser reads back exactly the fields that were rendered", () => {
    expect(parseProjectCardHead(renderProjectCard(FIELDS))).toEqual(FIELDS);
    const withIdentities: ProjectCardFields = { ...FIELDS, name: "Old Project 1.2", primaryIdentity: "Leonardo", subIdentities: ["Michelangelo", "IT Security"] };
    expect(parseProjectCardHead(renderProjectCard(withIdentities))).toEqual(withIdentities);
  });

  it("the free part below the end marker does not matter to the head", () => {
    expect(parseProjectCardHead(`${CARD}\nA shelf for board games.\n<!-- pantheon:end -->\n# Another heading\n`)).toEqual(FIELDS);
    expect(parseProjectCardHead(CARD.split("\n").slice(0, 9).join("\n"))).toEqual(FIELDS);
  });

  it("CR LF text parses to the same fields", () => {
    expect(parseProjectCardHead(CARD.replace(/\n/g, "\r\n"))).toEqual(FIELDS);
  });

  it("a hand-written file is not a card", () => {
    expect(parseProjectCardHead("# My notes\n\nThings to do.\n")).toBeUndefined();
    expect(parseProjectCardHead("")).toBeUndefined();
  });

  it.each([
    ["a marker line that differs by one character", headWith(0, MARKER.replace("v1", "v2"))],
    ["a marker line with a leading space", headWith(0, ` ${MARKER}`)],
    ["a missing end marker", headWith(8, "")],
    ["an end marker that differs", headWith(8, "<!-- pantheon:end-->")],
    ["a Project ID that is not a UUID", headWith(3, "- Project ID: 42")],
    ["an upper-case Project ID", headWith(3, `- Project ID: ${PROJECT_ID.toUpperCase()}`)],
    ["a heading that is not '# name'", headWith(1, "## Project-B")],
    ["a name outside the folder-name rule", headWith(1, "# .hidden")],
    ["a name with a slash", headWith(1, "# a/b")],
    ["a missing blank line after the heading", [...CARD.split("\n").slice(0, 2), ...CARD.split("\n").slice(3)].join("\n")],
    ["the labelled lines in another order", [...CARD.split("\n").slice(0, 3), CARD.split("\n")[4], CARD.split("\n")[3], ...CARD.split("\n").slice(5)].join("\n")],
    ["an AI system with a space", headWith(4, "- AI system: Claude Code")],
    ["an AI system with a pipe", headWith(4, "- AI system: Cl|aude")],
    ["a Created value that is not an ISO date-time", headWith(5, "- Created: yesterday")],
    ["a Created value without the Z", headWith(5, "- Created: 2026-12-22T21:00:00.000")],
    ["a Created value with month 13", headWith(5, "- Created: 2026-13-22T21:00:00.000Z")],
    ["a primary identity outside the identity-name rule", headWith(6, "- Primary identity: <b>x</b>")],
    ["a sub-identity outside the identity-name rule", headWith(7, "- Sub-identities: Michelangelo, ../x")],
    ["an empty sub-identity value", headWith(7, "- Sub-identities: ")],
    ["a label with other capitals", headWith(3, `- project id: ${PROJECT_ID}`)],
    ["an extra line inside the head", [...CARD.split("\n").slice(0, 8), "- Owner: karl", ...CARD.split("\n").slice(8)].join("\n")]
  ])("%s → not a card", (_label, text) => {
    expect(parseProjectCardHead(text)).toBeUndefined();
  });

  it("a head that ends after byte 2048 is not read as a card; the same card with a short list is", () => {
    const names = Array.from({ length: 60 }, (_v, i) => `Identity-${String(i).padStart(2, "0")}-${"x".repeat(28)}`);
    expect(names[0]?.length).toBe(40);
    const long = renderProjectCard({ ...FIELDS, subIdentities: names });
    expect(Buffer.byteLength(long.slice(0, long.indexOf("<!-- pantheon:end -->")), "utf8")).toBeGreaterThan(2048);
    expect(parseProjectCardHead(long)).toBeUndefined();
    const short = { ...FIELDS, subIdentities: names.slice(0, 3) };
    expect(parseProjectCardHead(renderProjectCard(short))).toEqual(short);
  });

  it("the end marker must lie whole inside the first 2048 bytes: one byte less and the head is not a card", () => {
    /** A card whose end marker (21 bytes) begins after exactly `start` bytes: one name of 1–3 characters, then one-letter names. */
    const cardWithMarkerAt = (start: number): string => {
      const prefix = `${CARD.split("\n").slice(0, 7).join("\n")}\n- Sub-identities: `;
      const room = start - 1 - Buffer.byteLength(prefix, "utf8");
      const n = Math.floor((room - 1) / 3);
      const text = `${prefix}${"x".repeat(room - 3 * n)}${", a".repeat(n)}\n<!-- pantheon:end -->\n`;
      expect(Buffer.byteLength(text.slice(0, text.indexOf("<!-- pantheon:end -->")), "utf8")).toBe(start);
      return text;
    };
    // 2027 + 21 = 2048: the marker's last byte is byte 2048 — still read.
    expect(parseProjectCardHead(cardWithMarkerAt(2027))?.subIdentities.length).toBeGreaterThan(500);
    // 2028 + 21 = 2049: the marker's last byte is cut off.
    expect(parseProjectCardHead(cardWithMarkerAt(2028))).toBeUndefined();
    expect(parseProjectCardHead(cardWithMarkerAt(2040))).toBeUndefined();
  });
});

describe("the purpose line of a card", () => {
  const withAbout = (...lines: string[]): string => [...CARD.split("\n").slice(0, 9), ...lines].join("\n");

  it("is the first line of the free part that is not blank, a heading or the placeholder", () => {
    expect(cardPurposeLine(withAbout("", "## About this project", "", PLACEHOLDER, "", "A shelf for board games.", "Second line."))).toBe("A shelf for board games.");
  });

  it("a card nobody wrote into has no purpose", () => {
    expect(cardPurposeLine(CARD)).toBeUndefined();
    expect(cardPurposeLine(withAbout("", "## About this project", ""))).toBeUndefined();
  });

  it("text without the end marker has no purpose", () => {
    expect(cardPurposeLine("# My notes\n\nA shelf for board games.\n")).toBeUndefined();
  });

  it("surrounding spaces are trimmed and CR LF is accepted", () => {
    expect(cardPurposeLine(withAbout("", "   A shelf for board games.  ").replace(/\n/g, "\r\n"))).toBe("A shelf for board games.");
  });

  it("a 200-character line comes back as 160 code points ending in an ellipsis", () => {
    const got = cardPurposeLine(withAbout("", "x".repeat(200)));
    expect(got).toBe(`${"x".repeat(159)}…`);
    expect(Array.from(got ?? "").length).toBe(160);
  });

  it("a line of exactly 160 code points comes back whole, and code points are counted, not UTF-16 units", () => {
    expect(cardPurposeLine(withAbout("", "y".repeat(160)))).toBe("y".repeat(160));
    const got = cardPurposeLine(withAbout("", "🎲".repeat(200)));
    expect(got).toBe(`${"🎲".repeat(159)}…`);
  });

  it.each([
    ["an escape character", "A shelf \x1b[31mfor games"],
    ["a NUL", "A shelf\x00"],
    ["a C1 control", "A shelf\u0085for games"],
    ["a DEL", "A shelf\x7ffor games"],
    ["a bidirectional override", "A shelf \u202efor games"],
    // Text a reader cannot see (review finding R1-3): format characters and the two Unicode line breaks.
    ["a zero-width space", "A shelf\u200bfor games"],
    ["a zero-width joiner", "A shelf\u200dfor games"],
    ["a word joiner", "A shelf\u2060for games"],
    ["a byte-order mark", "A shelf\ufefffor games"],
    ["a soft hyphen", "A shelf\u00adfor games"],
    ["an Arabic letter mark", "A shelf\u061cfor games"],
    ["a tag character", "A shelf\u{e0041}\u{e0042} for games"],
    ["a line separator", "A shelf\u2028for games"],
    ["a paragraph separator", "A shelf\u2029for games"],
    // Review round 2 (R2-3): characters outside the format class that still show nothing.
    ["a variation selector", "A shelf\ufe0ffor games"],
    ["a supplementary variation selector", "A shelf\u{e0100}for games"],
    ["a combining grapheme joiner", "A shelf\u034ffor games"],
    ["a Hangul filler", "A shelf\u3164for games"],
    ["a Hangul choseong filler", "A shelf\u115ffor games"],
    ["a braille blank", "A shelf\u2800for games"]
  ])("a line holding %s gives no purpose at all", (_label, line) => {
    expect(cardPurposeLine(withAbout("", line, "A clean second line."))).toBeUndefined();
  });

  it("a tab inside the line is allowed", () => {
    expect(cardPurposeLine(withAbout("", "A shelf\tfor board games."))).toBe("A shelf\tfor board games.");
  });
});

describe("the directory file (Projects.md)", () => {
  const BASE = "/Users/karl/AI_Users/karl/Claude";
  const entry = (over: Partial<DirectoryEntry> = {}): DirectoryEntry => ({
    name: "Project-B",
    path: `${BASE}/Project-B`,
    aiSystem: "Claude",
    primaryIdentity: null,
    subIdentities: [],
    createdAt: "2026-12-22T21:00:00.000Z",
    lastSessionAt: null,
    purpose: null,
    ...over
  });
  const input = (over: Partial<DirectoryInput> = {}): DirectoryInput => ({
    generatedAt: "2026-12-22T21:00:00.000Z",
    user: "karl",
    machine: "Mac-Mini",
    ready: [],
    notSetUp: [],
    notMoved: [],
    ...over
  });
  const FIRST_LINE = "<!-- Generated by Pantheon on 2026-12-22T21:00:00.000Z. Do not edit this file: every change is overwritten. -->";
  const TABLE_HEAD = "| Project | AI system | Primary identity | Sub-identities | Created | Last session | Purpose | Path |";
  const TABLE_RULE = "|---|---|---|---|---|---|---|---|";

  it("with all three sections the text is exactly the plan's layout", () => {
    const text = renderProjectsDirectory(
      input({
        ready: [
          entry(),
          entry({
            name: "Atlas",
            path: `${BASE}/Atlas`,
            primaryIdentity: "Leonardo",
            subIdentities: ["Michelangelo", "Raphael"],
            createdAt: null,
            lastSessionAt: "2026-12-21T08:30:00.000Z",
            purpose: "Maps for the trip"
          })
        ],
        notSetUp: [{ name: "cloned-repo", path: `${BASE}/cloned-repo` }],
        notMoved: [{ name: "Game_shelf", path: "/Users/karl/Documents/Claude Projects/Game_shelf" }]
      })
    );
    expect(text).toBe(
      [
        FIRST_LINE,
        "# Projects of karl on Mac-Mini",
        "",
        TABLE_HEAD,
        TABLE_RULE,
        `| Project-B | Claude | none yet | none | 2026-12-22T21:00:00.000Z | never | — | ${BASE}/Project-B |`,
        `| Atlas | Claude | Leonardo | Michelangelo, Raphael | — | 2026-12-21T08:30:00.000Z | Maps for the trip | ${BASE}/Atlas |`,
        "",
        "## Not set up yet",
        "",
        `- cloned-repo — ${BASE}/cloned-repo`,
        "",
        "## Not yet moved into this layout",
        "",
        "- Game_shelf — /Users/karl/Documents/Claude Projects/Game_shelf",
        ""
      ].join("\n")
    );
  });

  it("with no entries at all the table is replaced by one line and no list heading is written", () => {
    expect(renderProjectsDirectory(input())).toBe([FIRST_LINE, "# Projects of karl on Mac-Mini", "", "No projects yet.", ""].join("\n"));
  });

  it("old-root folders that are only counted get the section's heading and one line, also when none of that root is written [R3-2]", () => {
    const text = renderProjectsDirectory(input({ notMoved: [], notMovedLeftOut: 2 }));
    expect(text).toBe(
      [FIRST_LINE, "# Projects of karl on Mac-Mini", "", "No projects yet.", "", "## Not yet moved into this layout", "", "- … and 2 more, in folders whose names Pantheon does not list.", ""].join("\n")
    );
    // With a written folder the line follows it under the one heading; a count of zero adds nothing.
    const both = renderProjectsDirectory(input({ notMoved: [{ name: "Game_shelf", path: "/old/Game_shelf" }], notMovedLeftOut: 1 }));
    expect(both.split("\n").slice(-5)).toEqual(["## Not yet moved into this layout", "", "- Game_shelf — /old/Game_shelf", "- … and 1 more, in folders whose names Pantheon does not list.", ""]);
    expect(renderProjectsDirectory(input({ notMovedLeftOut: 0 }))).toBe(renderProjectsDirectory(input()));
  });

  it("an empty list leaves its heading out; the other list keeps its own", () => {
    const text = renderProjectsDirectory(input({ notMoved: [{ name: "Game_shelf", path: "/old/Game_shelf" }] }));
    expect(text).toBe(
      [FIRST_LINE, "# Projects of karl on Mac-Mini", "", "No projects yet.", "", "## Not yet moved into this layout", "", "- Game_shelf — /old/Game_shelf", ""].join("\n")
    );
    expect(text).not.toContain("Not set up yet");
  });

  it("inside a table cell a pipe is written escaped and a line break becomes a space", () => {
    const text = renderProjectsDirectory(input({ ready: [entry({ purpose: "a|b" }), entry({ name: "Two", purpose: "line one\nline two\r\nline three" })] }));
    const rows = text.split("\n").filter((l) => l.startsWith("| ") && l !== TABLE_HEAD);
    expect(rows[0]).toBe(`| Project-B | Claude | none yet | none | 2026-12-22T21:00:00.000Z | never | a\\|b | ${BASE}/Project-B |`);
    expect(rows[1]).toBe(`| Two | Claude | none yet | none | 2026-12-22T21:00:00.000Z | never | line one line two line three | ${BASE}/Project-B |`);
  });

  it("a backslash in front of a pipe cannot un-escape it: the cell still ends where it should", () => {
    const text = renderProjectsDirectory(input({ ready: [entry({ purpose: "a\\|b | c" })] }));
    const row = text.split("\n").find((l) => l.startsWith("| Project-B"));
    // Reading the row the way a GitHub-flavoured table does: a backslash escapes the next character, an unescaped pipe ends a cell.
    const cells: string[] = [];
    let current = "";
    const body = (row ?? "").slice(1);
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (ch === "\\") {
        current += ch + (body[i + 1] ?? "");
        i++;
      } else if (ch === "|") {
        cells.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    expect(cells.length).toBe(8);
    expect(cells[7]).toBe(`${BASE}/Project-B`);
    expect(cells[6]).toBe("a\\\\\\|b \\| c");
  });

  it("a plain backslash that is not in front of a pipe is left as written", () => {
    const text = renderProjectsDirectory(input({ ready: [entry({ purpose: "C:\\temp and a\\b" })] }));
    expect(text).toContain("| C:\\temp and a\\b |");
  });

  it("400 projects with 160-character purposes are cut at a row boundary under 48 KiB, and the last line counts what was left out", () => {
    const ready = Array.from({ length: 400 }, (_v, i) => entry({ name: `Project-${String(i).padStart(3, "0")}`, path: `${BASE}/Project-${String(i).padStart(3, "0")}`, purpose: "p".repeat(160) }));
    const text = renderProjectsDirectory(input({ ready, notSetUp: [{ name: "left-out-too", path: `${BASE}/left-out-too` }] }));
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(49152);
    expect(text.endsWith("\n")).toBe(true);
    const lines = text.slice(0, -1).split("\n");
    const rows = lines.filter((l) => l.startsWith("| Project-"));
    expect(rows.length).toBeGreaterThan(100);
    expect(rows.length).toBeLessThan(400);
    for (const row of rows) expect(row.endsWith(" |")).toBe(true);
    // Rows are written in order, so the first one left out is number rows.length.
    expect(rows[rows.length - 1]).toContain(`Project-${String(rows.length - 1).padStart(3, "0")} `);
    const last = lines[lines.length - 1] ?? "";
    const left = /^… and (\d+) more\. The full list is on the Console page\.$/.exec(last);
    expect(left).not.toBeNull();
    // 400 projects and the one folder that is not set up: every entry that is not in the text is counted.
    expect(Number(left?.[1])).toBe(400 - rows.length + 1);
    expect(lines[lines.length - 2]).toBe("");
    expect(text).not.toContain("Not set up yet");
    // One more row would not have fitted together with the closing line.
    const oneMore = Buffer.byteLength(text, "utf8") + Buffer.byteLength(rows[0] ?? "", "utf8") + 1;
    expect(oneMore).toBeGreaterThan(49152);
  });

  it("a cut inside a list keeps the list's heading and counts the rest", () => {
    const notMoved = Array.from({ length: 2000 }, (_v, i) => ({ name: `Old-${String(i).padStart(4, "0")}`, path: `/Users/karl/Documents/Claude Projects/Old-${String(i).padStart(4, "0")}` }));
    const text = renderProjectsDirectory(input({ ready: [entry()], notMoved }));
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(49152);
    const lines = text.slice(0, -1).split("\n");
    const items = lines.filter((l) => l.startsWith("- Old-"));
    expect(items.length).toBeGreaterThan(100);
    expect(text).toContain("## Not yet moved into this layout");
    expect(lines[lines.length - 1]).toBe(`… and ${2000 - items.length} more. The full list is on the Console page.`);
  });

  it("everything that fits is written without a closing count", () => {
    const text = renderProjectsDirectory(input({ ready: [entry(), entry({ name: "Two" }), entry({ name: "Three" })] }));
    expect(text).not.toContain("more. The full list");
    expect(text.split("\n").filter((l) => l.startsWith("| ") && l !== TABLE_HEAD).length).toBe(3);
  });
});
