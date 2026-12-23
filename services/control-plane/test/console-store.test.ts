import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import type { CardFace } from "../src/console/cards.js";
import {
  ProjectNameTakenError,
  SqliteConsoleStore,
  type ConsoleProjectRow,
  type ConsoleSessionRow,
  type SubmitLogFields,
  type SubmitLogInsert,
  type SubmitLogOutcome
} from "../src/console/store.js";
import { SUBMIT_MAX_BYTES } from "../src/console/submit.js";

const T0 = "2026-10-16T10:00:00.000Z";
const T1 = "2026-10-16T11:00:00.000Z";
const T2 = "2026-10-16T12:00:00.000Z";

const face = (over: Partial<CardFace> = {}): CardFace => ({
  turnUuid: "turn-1",
  sessionId: "sess-1",
  machine: "Mac-Mini",
  projectKey: "pantheon-harness",
  createdAt: T0,
  kind: "reply",
  title: "Done",
  tldrMasked: "TL;DR: all good",
  byteStart: 0,
  byteEnd: 100,
  toolCallCount: 2,
  thinkingChars: 40,
  ...over
});

const session = (over: Partial<Omit<ConsoleSessionRow, "version" | "createdAt" | "updatedAt" | "closedAt">> = {}): Omit<ConsoleSessionRow, "version" | "createdAt" | "updatedAt" | "closedAt"> => ({
  machine: "Mac-Mini",
  tmuxSession: "work",
  paneId: "%1",
  claudePid: 4242,
  sessionId: "sess-1",
  procStart: "Fri Oct 16 09:00:00 2026",
  cwd: "/Users/karl/proj",
  projectKey: "proj",
  reachable: true,
  status: "busy",
  waitingFor: null,
  state: "working",
  stateReason: null,
  transcriptOffset: 0,
  transcriptSize: 0,
  lastSeenAt: T0,
  endedAt: null,
  ...over
});

const NO_NEEDS = { needsYou: false, needsKind: null } as const;
const ASKS = { needsYou: true, needsKind: "reply_question", asksYou: true, options: ["A1", "A2"] } as const;

/** Every column F1 gave `console_card`, in order (HEAD `src/console/store.ts`). */
const F1_CARD_COLUMNS = [
  "id", "session_id", "turn_uuid", "machine", "project_key", "kind", "title", "tldr_masked", "byte_start", "byte_end",
  "tool_call_count", "thinking_chars", "needs_you", "needs_kind", "dismissed_at", "purge_after", "version", "created_at", "updated_at"
];

/** F1's DDL verbatim (HEAD `src/console/store.ts`, `SCHEMA`): the shape of a database the F1 build wrote. */
const F1_SCHEMA = `
CREATE TABLE IF NOT EXISTS console_session (
  machine           TEXT NOT NULL,
  session_id        TEXT NOT NULL,
  tmux_session      TEXT NOT NULL,
  pane_id           TEXT NOT NULL,
  claude_pid        INTEGER NOT NULL,
  proc_start        TEXT NOT NULL,
  cwd               TEXT NOT NULL,
  project_key       TEXT NOT NULL,
  reachable         INTEGER NOT NULL DEFAULT 1,
  status            TEXT NOT NULL,
  waiting_for       TEXT,
  state             TEXT NOT NULL,
  state_reason      TEXT,
  transcript_offset INTEGER NOT NULL DEFAULT 0,
  transcript_size   INTEGER NOT NULL DEFAULT 0,
  last_seen_at      TEXT NOT NULL,
  ended_at          TEXT,
  version           INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  PRIMARY KEY (machine, session_id)
);
CREATE INDEX IF NOT EXISTS idx_console_session_machine_project ON console_session (machine, project_key);

CREATE TABLE IF NOT EXISTS console_card (
  id              TEXT PRIMARY KEY,
  session_id      TEXT NOT NULL,
  turn_uuid       TEXT NOT NULL,
  machine         TEXT NOT NULL,
  project_key     TEXT NOT NULL,
  kind            TEXT NOT NULL,
  title           TEXT NOT NULL CHECK (length(title) <= 120),
  tldr_masked     TEXT NOT NULL CHECK (length(tldr_masked) <= 1024),
  byte_start      INTEGER NOT NULL,
  byte_end        INTEGER NOT NULL,
  tool_call_count INTEGER NOT NULL DEFAULT 0,
  thinking_chars  INTEGER NOT NULL DEFAULT 0,
  needs_you       INTEGER NOT NULL DEFAULT 0,
  needs_kind      TEXT,
  dismissed_at    TEXT,
  purge_after     TEXT NOT NULL,
  version         INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_console_card_turn ON console_card (session_id, turn_uuid);
CREATE INDEX IF NOT EXISTS idx_console_card_machine_project ON console_card (machine, project_key);
CREATE INDEX IF NOT EXISTS idx_console_card_purge ON console_card (purge_after);
CREATE INDEX IF NOT EXISTS idx_console_card_created ON console_card (created_at);
`;

/** `face()`'s card id, as the store derives it. */
const CARD_ID = createHash("sha256").update("sess-1\nturn-1").digest("hex").slice(0, 32);
/** The idempotency key of the rows below (named so a secret scanner does not read it as a key assignment: triage 5). */
const IDEM = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

type AttemptedInsert = Extract<SubmitLogInsert, { rowKind: "attempted" }>;

/** The write-ahead row the submit route appends before any dial (Task 6's shape). */
const attempted = (over: Partial<SubmitLogFields> = {}): AttemptedInsert => ({
  at: T0,
  idempotencyKey: IDEM,
  rowKind: "attempted",
  machine: "Mac-Mini",
  tmuxSession: "work",
  paneId: "%1",
  claudePid: 4242,
  sessionId: "sess-1",
  procStart: "1760605200",
  statusAtSend: "idle",
  cardId: CARD_ID,
  textMasked: "A1 — go ahead",
  ...over
});

const columnNames = (store: SqliteConsoleStore, table: string): string[] =>
  ((store as unknown as { db: Database.Database }).db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);

describe("SqliteConsoleStore", () => {
  it("upserting a card twice for one turn keeps one row and bumps version", () => {
    const s = new SqliteConsoleStore();
    const a = s.upsertCard(face(), NO_NEEDS, 30, T0);
    const b = s.upsertCard(face({ tldrMasked: "TL;DR: revised" }), { needsYou: true, needsKind: "waiting" }, 30, T1);
    expect(b.id).toBe(a.id);
    expect(a.id).toMatch(/^[0-9a-f]{32}$/);
    expect(a.version).toBe(1);
    expect(b.version).toBe(2);
    expect(b.tldrMasked).toBe("TL;DR: revised");
    expect(b.needsYou).toBe(true);
    expect(b.needsKind).toBe("waiting");
    expect(b.updatedAt).toBe(T1);
    expect(s.listCards({})).toHaveLength(1);
  });

  it("listCards returns newest first and honours needsYouOnly", () => {
    const s = new SqliteConsoleStore();
    s.upsertCard(face({ turnUuid: "a", createdAt: T0 }), NO_NEEDS, 30, T0);
    s.upsertCard(face({ turnUuid: "b", createdAt: T2 }), { needsYou: true, needsKind: "menu_on_screen" }, 30, T2);
    s.upsertCard(face({ turnUuid: "c", createdAt: T1, machine: "Other", projectKey: "x" }), NO_NEEDS, 30, T1);
    expect(s.listCards({}).map((c) => c.turnUuid)).toEqual(["b", "c", "a"]);
    expect(s.listCards({ needsYouOnly: true }).map((c) => c.turnUuid)).toEqual(["b"]);
    expect(s.listCards({ machine: "Other" }).map((c) => c.turnUuid)).toEqual(["c"]);
    expect(s.listCards({ projectKey: "pantheon-harness" }).map((c) => c.turnUuid)).toEqual(["b", "a"]);
    expect(s.listCards({}, 2)).toHaveLength(2);
  });

  it("getCard returns the row by id and undefined for an unknown id", () => {
    const s = new SqliteConsoleStore();
    const c = s.upsertCard(face(), NO_NEEDS, 30, T0);
    expect(s.getCard(c.id)).toEqual(c);
    expect(s.getCard("nope")).toBeUndefined();
  });

  it("purgeExpired removes rows past purge_after and returns the count", () => {
    const s = new SqliteConsoleStore();
    s.upsertCard(face({ turnUuid: "old" }), NO_NEEDS, 1, T0);
    s.upsertCard(face({ turnUuid: "new" }), NO_NEEDS, 30, T0);
    s.upsertSession(session(), T0);
    expect(s.purgeExpired("2026-10-16T23:00:00.000Z")).toBe(0);
    expect(s.purgeExpired("2026-10-18T00:00:00.000Z")).toBe(1);
    expect(s.listCards({}).map((c) => c.turnUuid)).toEqual(["new"]);
    expect(s.purgeExpired("2027-01-01T00:00:00.000Z")).toBe(1);
    expect(s.listSessions()).toHaveLength(1);
  });

  it("a face never stores more than the masked TL;DR (no column holds reply text)", () => {
    const s = new SqliteConsoleStore();
    const db = (s as unknown as { db: Database.Database }).db;
    const forbidden = /full_text|reply|reasoning|tool_output|prompt/;
    const textAllowed = new Set([
      "id", "session_id", "turn_uuid", "machine", "project_key", "kind", "title", "tldr_masked", "needs_kind",
      "dismissed_at", "purge_after", "created_at", "updated_at", "options_json", "answered_at",
      "tmux_session", "pane_id", "proc_start", "cwd", "status", "waiting_for", "state", "state_reason", "last_seen_at", "ended_at", "closed_at",
      // console_submit_log: labels plus Karl's own masked words (text_masked, ≤ 4 KiB) — nothing a session wrote.
      "at", "idempotency_key", "row_kind", "outcome", "reason", "status_at_send", "card_id", "text_masked", "pane_tail_hash",
      // Identity slice 1: the profile's user on an audit row; console_project holds names, a path and labels — no card text, no purpose line.
      "owner", "project_id", "ai_system", "name", "name_key", "path", "origin"
    ]);
    for (const table of ["console_card", "console_session", "console_submit_log", "console_project"]) {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string }[];
      expect(cols.length).toBeGreaterThan(0);
      for (const c of cols) {
        expect(c.name).not.toMatch(forbidden);
        if (c.type !== "INTEGER") expect(textAllowed.has(c.name), `${table}.${c.name}`).toBe(true);
      }
    }
    const cardCols = (db.prepare("PRAGMA table_info(console_card)").all() as { name: string }[]).map((c) => c.name);
    expect(cardCols).toEqual(expect.arrayContaining(["title", "tldr_masked", "needs_kind", "options_json"]));
  });

  it("version, created_at, updated_at exist on both tables", () => {
    const s = new SqliteConsoleStore();
    const db = (s as unknown as { db: Database.Database }).db;
    for (const table of ["console_card", "console_session"]) {
      const names = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
      expect(names).toEqual(expect.arrayContaining(["version", "created_at", "updated_at"]));
    }
  });

  it("creates the brief's indexes", () => {
    const s = new SqliteConsoleStore();
    const db = (s as unknown as { db: Database.Database }).db;
    const idx = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_console_%'").all() as { name: string }[]).map((r) => r.name);
    expect(idx).toEqual(expect.arrayContaining([
      "idx_console_session_machine_project", "idx_console_card_turn", "idx_console_card_purge", "idx_console_card_created",
      "idx_console_submit_log_key_kind", "idx_console_submit_log_card"
    ]));
    const list = db.pragma("index_list(console_submit_log)") as { name: string; unique: number }[];
    expect(list.find((i) => i.name === "idx_console_submit_log_key_kind")).toMatchObject({ unique: 1 });
    expect(list.find((i) => i.name === "idx_console_submit_log_card")).toMatchObject({ unique: 0 });
  });

  it("markEnded sets ended_at and leaves cards in place", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(session(), T0);
    s.upsertCard(face(), NO_NEEDS, 30, T0);
    s.markEnded("Mac-Mini", "sess-1", T1);
    const [row] = s.listSessions("Mac-Mini");
    expect(row?.endedAt).toBe(T1);
    expect(row?.updatedAt).toBe(T1);
    expect(row?.version).toBe(2);
    expect(s.listCards({})).toHaveLength(1);
  });

  it("upsertSession round-trips every field including transcriptSize and keeps createdAt", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(session({ transcriptOffset: 10, transcriptSize: 99, waitingFor: "approve", status: "waiting", state: "needs_you", stateReason: "approve" }), T0);
    s.upsertSession(session({ transcriptOffset: 50, transcriptSize: 120, lastSeenAt: T1 }), T1);
    const rows = s.listSessions();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      ...session({ transcriptOffset: 50, transcriptSize: 120, lastSeenAt: T1 }),
      closedAt: null,
      version: 2,
      createdAt: T0,
      updatedAt: T1
    });
    expect(s.listSessions("Nowhere")).toEqual([]);
  });

  it("two stores on one file share the tables (schema is idempotent)", () => {
    const dir = mkdtempSync(join(tmpdir(), "console-store-"));
    try {
      const file = join(dir, "c.db");
      const a = new SqliteConsoleStore(file);
      const c = a.upsertCard(face(), NO_NEEDS, 30, T0);
      a.upsertSession(session(), T0);
      const b = new SqliteConsoleStore(file);
      expect(b.getCard(c.id)).toEqual(c);
      expect(b.listSessions()).toHaveLength(1);
      const mode = (b as unknown as { db: Database.Database }).db.pragma("journal_mode", { simple: true });
      expect(mode).toBe("wal");
      a.close();
      b.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("purgeExpired throws on a malformed now instead of deleting everything", () => {
    const s = new SqliteConsoleStore();
    s.upsertCard(face(), NO_NEEDS, 30, T0);
    for (const bad of ["garbage", "Invalid Date", "NaN"]) expect(() => s.purgeExpired(bad)).toThrow(RangeError);
    expect(s.listCards({})).toHaveLength(1);
  });

  it("purgeExpired normalises an offset-bearing now to UTC", () => {
    const s = new SqliteConsoleStore();
    s.upsertCard(face({ turnUuid: "a" }), NO_NEEDS, 1, "2026-10-16T09:00:00.000Z"); // expires 2026-10-17T09:00Z
    s.upsertCard(face({ turnUuid: "b" }), NO_NEEDS, 1, "2026-10-16T11:00:00.000Z"); // expires 2026-10-17T11:00Z
    // 12:00+02:00 is 10:00Z: only "a" is expired.
    expect(s.purgeExpired("2026-10-17T12:00:00+02:00")).toBe(1);
    expect(s.listCards({}).map((c) => c.turnUuid)).toEqual(["b"]);
  });

  it("listCards throws RangeError on a non-positive or non-integer limit", () => {
    const s = new SqliteConsoleStore();
    for (const bad of [0, -1, 1.5, Number.NaN]) expect(() => s.listCards({}, bad)).toThrow(RangeError);
    expect(s.listCards({}, undefined)).toEqual([]);
  });

  it("a re-upsert keeps the row's created_at and dismissed_at", () => {
    const s = new SqliteConsoleStore();
    const a = s.upsertCard(face({ createdAt: T0 }), NO_NEEDS, 30, T0);
    const db = (s as unknown as { db: Database.Database }).db;
    db.prepare("UPDATE console_card SET dismissed_at = ? WHERE id = ?").run(T1, a.id);
    const b = s.upsertCard(face({ createdAt: T2 }), NO_NEEDS, 30, T2);
    expect(b.createdAt).toBe(T0);
    expect(b.dismissedAt).toBe(T1);
    expect(b.version).toBe(2);
  });

  it("upsertSession after markEnded with endedAt null resurrects the session", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(session(), T0);
    s.markEnded("Mac-Mini", "sess-1", T1);
    s.upsertSession(session({ lastSeenAt: T2 }), T2);
    const [row] = s.listSessions();
    expect(row?.endedAt).toBeNull();
    expect(row?.version).toBe(3);
  });

  it("an oversize title or TL;DR is rejected by the table", () => {
    const s = new SqliteConsoleStore();
    expect(() => s.upsertCard(face({ title: "t".repeat(121) }), NO_NEEDS, 30, T0)).toThrow(/CHECK/);
    expect(() => s.upsertCard(face({ tldrMasked: "x".repeat(1025) }), NO_NEEDS, 30, T0)).toThrow(/CHECK/);
    expect(() => s.upsertCard(face({ title: "t".repeat(120), tldrMasked: "x".repeat(1024) }), NO_NEEDS, 30, T0)).not.toThrow();
  });

  it("the card id is sha256(session_id, newline, turn_uuid) and cannot be spoofed by shifting the boundary", () => {
    const s = new SqliteConsoleStore();
    const a = s.upsertCard(face({ sessionId: "ab", turnUuid: "c" }), NO_NEEDS, 30, T0);
    const b = s.upsertCard(face({ sessionId: "a", turnUuid: "bc" }), NO_NEEDS, 30, T0);
    expect(a.id).not.toBe(b.id);
    expect(a.id).toBe(createHash("sha256").update("ab\nc").digest("hex").slice(0, 32));
  });

  it("reachable round-trips through upsertSession and only a stored 1 reads back as true", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(session({ reachable: false }), T0);
    expect(s.listSessions()[0]?.reachable).toBe(false);
    s.upsertSession(session({ reachable: true }), T1);
    expect(s.listSessions()[0]?.reachable).toBe(true);
    const db = (s as unknown as { db: Database.Database }).db;
    db.prepare("UPDATE console_session SET reachable = 7").run();
    expect(s.listSessions()[0]?.reachable).toBe(false);
    const col = (db.prepare("PRAGMA table_info(console_session)").all() as { name: string; type: string; notnull: number; dflt_value: string }[]).find((c) => c.name === "reachable");
    expect(col).toMatchObject({ type: "INTEGER", notnull: 1, dflt_value: "1" });
  });

  it("clearNeedsYou clears only that session's flagged cards and bumps their version", () => {
    const s = new SqliteConsoleStore();
    const flagged = s.upsertCard(face({ turnUuid: "t1", kind: "menu" }), { needsYou: true, needsKind: "menu_on_screen" }, 30, T0);
    const plain = s.upsertCard(face({ turnUuid: "t2" }), NO_NEEDS, 30, T0);
    const other = s.upsertCard(face({ sessionId: "sess-2", turnUuid: "t1" }), { needsYou: true, needsKind: "waiting" }, 30, T0);
    expect(s.clearNeedsYou("Mac-Mini", "sess-1", T1)).toBe(1);
    expect(s.getCard(flagged.id)).toMatchObject({ needsYou: false, needsKind: null, kind: "reply", version: 2, updatedAt: T1 });
    expect(s.getCard(plain.id)).toMatchObject({ version: 1, updatedAt: T0 });
    expect(s.getCard(other.id)).toMatchObject({ needsYou: true, needsKind: "waiting", version: 1 });
    expect(s.clearNeedsYou("Mac-Mini", "sess-1", T2)).toBe(0);
  });

  it("latestCard returns the session's newest card and setCardNeeds sets its flags", () => {
    const s = new SqliteConsoleStore();
    expect(s.latestCard("Mac-Mini", "sess-1")).toBeUndefined();
    s.upsertCard(face({ turnUuid: "old", createdAt: T0 }), NO_NEEDS, 30, T0);
    const newest = s.upsertCard(face({ turnUuid: "new", createdAt: T1 }), NO_NEEDS, 30, T1);
    s.upsertCard(face({ sessionId: "sess-2", turnUuid: "x", createdAt: T2 }), NO_NEEDS, 30, T2);
    expect(s.latestCard("Mac-Mini", "sess-1")?.id).toBe(newest.id);
    expect(s.latestCard("Studio", "sess-1")).toBeUndefined();
    const updated = s.setCardNeeds(newest.id, { needsYou: true, needsKind: "sentinel", kind: "commit_approval" }, T2);
    expect(updated).toMatchObject({ needsYou: true, needsKind: "sentinel", kind: "commit_approval", version: 2, updatedAt: T2 });
    expect(s.setCardNeeds("no-such-id", { needsYou: true, needsKind: "waiting", kind: "reply" }, T2)).toBeUndefined();
  });
});

describe("SqliteConsoleStore F2 card columns", () => {
  it("upsertCard persists asksYou and options, defaulting to false and [] when omitted", () => {
    const s = new SqliteConsoleStore();
    const db = (s as unknown as { db: Database.Database }).db;
    const a = s.upsertCard(face(), NO_NEEDS, 30, T0);
    expect(a).toMatchObject({ asksYou: false, options: [], answeredAt: null });
    const b = s.upsertCard(face(), { needsYou: true, needsKind: "reply_question", asksYou: true, options: ["A1", "B2"] }, 30, T1);
    expect(b).toMatchObject({ id: a.id, asksYou: true, options: ["A1", "B2"], needsYou: true, needsKind: "reply_question", version: 2 });
    expect(s.getCard(a.id)).toEqual(b);
    expect(db.prepare("SELECT options_json, asks_you FROM console_card WHERE id = ?").get(a.id)).toEqual({ options_json: '["A1","B2"]', asks_you: 1 });
    // The needs are refreshed on every upsert: omitted again means false and [] again.
    expect(s.upsertCard(face(), NO_NEEDS, 30, T2)).toMatchObject({ asksYou: false, options: [], version: 3 });
  });

  it("setCardNeeds replaces options only when they are given", () => {
    const s = new SqliteConsoleStore();
    const c = s.upsertCard(face(), ASKS, 30, T0);
    // A stronger signal takes the flags; the reply's options survive for when it clears (Task 10: sticky reply_question).
    expect(s.setCardNeeds(c.id, { needsYou: true, needsKind: "sentinel", kind: "commit_approval" }, T1)).toMatchObject({
      needsKind: "sentinel", kind: "commit_approval", asksYou: true, options: ["A1", "A2"], version: 2
    });
    expect(s.setCardNeeds(c.id, { needsYou: true, needsKind: "reply_question", kind: "reply", options: ["B1"] }, T2)?.options).toEqual(["B1"]);
    expect(s.setCardNeeds(c.id, { needsYou: false, needsKind: null, kind: "reply", options: [] }, T2)?.options).toEqual([]);
  });

  it("options_json refuses more than 12 ids, an id over 8 chars or outside the id charset, and writes nothing", () => {
    const s = new SqliteConsoleStore();
    const c = s.upsertCard(face(), NO_NEEDS, 30, T0);
    const thirteen = Array.from({ length: 13 }, (_, i) => `A${i}`);
    expect(() => s.upsertCard(face(), { ...NO_NEEDS, options: thirteen }, 30, T1)).toThrow(RangeError);
    const flag = (options: readonly string[]) => s.setCardNeeds(c.id, { needsYou: true, needsKind: "reply_question", kind: "reply", options }, T1);
    expect(() => flag(thirteen)).toThrow(RangeError);
    expect(() => flag(["ABCDEFGHI"])).toThrow(RangeError);
    for (const bad of ["", "A 1", "A\n", "<b>", "A'1", "-A", ".A", "é1", "A1\u0000"]) expect(() => flag([bad]), JSON.stringify(bad)).toThrow(RangeError);
    expect(s.getCard(c.id)).toEqual(c);
    const twelve = ["A", "B1", "C12", "ABCDEFGH", "a-b", "v1.2", "x_y", "Z9", "Q", "R", "S", "T"];
    expect(flag(twelve)?.options).toEqual(twelve);
  });

  it("markAnswered clears needs_you and sets answered_at; markDismissed clears needs_you only for reply_question", () => {
    const s = new SqliteConsoleStore();
    const q = s.upsertCard(face({ turnUuid: "q" }), ASKS, 30, T0);
    const q2 = s.upsertCard(face({ turnUuid: "q2" }), ASKS, 30, T0);
    const w = s.upsertCard(face({ turnUuid: "w" }), { needsYou: true, needsKind: "waiting" }, 30, T0);
    const m = s.upsertCard(face({ turnUuid: "m", kind: "menu" }), { needsYou: true, needsKind: "menu_on_screen" }, 30, T0);
    expect(s.markAnswered(q.id, T1)).toMatchObject({
      needsYou: false, needsKind: "reply_question", asksYou: true, options: ["A1", "A2"], answeredAt: T1, dismissedAt: null, version: 2, updatedAt: T1
    });
    expect(s.markAnswered("no-such-id", T1)).toBeUndefined();
    expect(s.markDismissed(q2.id, T2)).toMatchObject({ needsYou: false, needsKind: "reply_question", dismissedAt: T2, answeredAt: null, version: 2, updatedAt: T2 });
    // A waiting / menu signal is the session's state: a dismissal does not clear it.
    expect(s.markDismissed(w.id, T2)).toMatchObject({ needsYou: true, needsKind: "waiting", dismissedAt: T2, version: 2, updatedAt: T2 });
    expect(s.markDismissed(m.id, T2)).toMatchObject({ needsYou: true, needsKind: "menu_on_screen", kind: "menu", dismissedAt: T2 });
    expect(s.markDismissed("no-such-id", T2)).toBeUndefined();
    expect(s.listCards({ needsYouOnly: true }).map((c) => c.turnUuid).sort()).toEqual(["m", "w"]);
  });

  it("ruling T11-19 (I-2): markAnswered sets answered_at on any card but clears needs_you only for a reply_question — a sentinel or waiting flag that is still up keeps the card raised", () => {
    const s = new SqliteConsoleStore();
    const sentinel = s.upsertCard(face({ turnUuid: "s" }), { needsYou: true, needsKind: "sentinel", asksYou: true, options: ["A1", "A2"] }, 30, T0);
    const waiting = s.upsertCard(face({ turnUuid: "w" }), { needsYou: true, needsKind: "waiting", asksYou: true }, 30, T0);
    const plain = s.upsertCard(face({ turnUuid: "p" }), { needsYou: false, needsKind: null, asksYou: true }, 30, T0);
    expect(s.markAnswered(sentinel.id, T1)).toMatchObject({ needsYou: true, needsKind: "sentinel", answeredAt: T1, version: 2, updatedAt: T1 });
    expect(s.markAnswered(waiting.id, T1)).toMatchObject({ needsYou: true, needsKind: "waiting", answeredAt: T1, version: 2 });
    expect(s.markAnswered(plain.id, T1)).toMatchObject({ needsYou: false, needsKind: null, answeredAt: T1, version: 2 });
  });

  it("a re-upsert keeps answered_at and takes the needs it is given", () => {
    const s = new SqliteConsoleStore();
    const a = s.upsertCard(face(), ASKS, 30, T0);
    s.markAnswered(a.id, T1);
    expect(s.upsertCard(face(), ASKS, 30, T2)).toMatchObject({ answeredAt: T1, needsYou: true, version: 3 });
    expect(s.upsertCard(face(), NO_NEEDS, 30, T2)).toMatchObject({ answeredAt: T1, needsYou: false, version: 4 });
  });

  it("a stored options_json that is not an array of ids reads as [], and asks_you reads true only for a stored 1", () => {
    const s = new SqliteConsoleStore();
    const db = (s as unknown as { db: Database.Database }).db;
    const c = s.upsertCard(face(), ASKS, 30, T0);
    for (const bad of ["nope", "{}", '"A1"', '["A1", 2]', '["A1", "toolongid"]', "[]"]) {
      db.prepare("UPDATE console_card SET options_json = ?, asks_you = 7 WHERE id = ?").run(bad, c.id);
      expect(s.getCard(c.id), bad).toMatchObject({ options: [], asksYou: false });
    }
    // The read side re-checks the count as the write side does: 13 conforming ids read as none, 12 read back.
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `A${i}`);
    db.prepare("UPDATE console_card SET options_json = ? WHERE id = ?").run(JSON.stringify(ids(13)), c.id);
    expect(s.getCard(c.id)?.options).toEqual([]);
    db.prepare("UPDATE console_card SET options_json = ? WHERE id = ?").run(JSON.stringify(ids(12)), c.id);
    expect(s.getCard(c.id)?.options).toEqual(ids(12));
  });

  it("an F1 database gains the new card columns without data loss", () => {
    const dir = mkdtempSync(join(tmpdir(), "console-store-f1-"));
    try {
      const file = join(dir, "f1.db");
      const raw = new Database(file);
      raw.exec(F1_SCHEMA);
      raw
        .prepare(
          `INSERT INTO console_card (${F1_CARD_COLUMNS.join(", ")})
           VALUES (?, 'sess-1', 'turn-1', 'Mac-Mini', 'pantheon-harness', 'reply', 'Done', 'TL;DR: all good', 0, 100, 2, 40, 1, 'waiting', NULL, '2027-01-14T10:00:00.000Z', 3, ?, ?)`
        )
        .run(CARD_ID, T0, T1);
      raw
        .prepare(
          `INSERT INTO console_session (machine, session_id, tmux_session, pane_id, claude_pid, proc_start, cwd, project_key, reachable, status, waiting_for, state, state_reason, transcript_offset, transcript_size, last_seen_at, ended_at, version, created_at, updated_at)
           VALUES ('Mac-Mini', 'sess-1', 'work', '%1', 4242, 'Fri Oct 16 09:00:00 2026', '/Users/karl/proj', 'proj', 1, 'busy', NULL, 'working', NULL, 0, 0, ?, NULL, 1, ?, ?)`
        )
        .run(T0, T0, T0);
      expect((raw.pragma("table_info(console_card)") as { name: string }[]).map((c) => c.name)).toEqual(F1_CARD_COLUMNS);
      expect(raw.prepare("SELECT name FROM sqlite_master WHERE name = 'console_submit_log'").get()).toBeUndefined();
      raw.close();

      const s = new SqliteConsoleStore(file);
      const db = (s as unknown as { db: Database.Database }).db;
      const cols = db.pragma("table_info(console_card)") as { name: string; type: string; notnull: number; dflt_value: string | null }[];
      expect(cols.map((c) => c.name)).toEqual([...F1_CARD_COLUMNS, "asks_you", "options_json", "answered_at"]);
      expect(cols.find((c) => c.name === "asks_you")).toMatchObject({ type: "INTEGER", notnull: 1, dflt_value: "0" });
      expect(cols.find((c) => c.name === "options_json")).toMatchObject({ type: "TEXT", notnull: 1, dflt_value: "'[]'" });
      expect(cols.find((c) => c.name === "answered_at")).toMatchObject({ type: "TEXT", notnull: 0, dflt_value: null });
      expect(s.getCard(CARD_ID)).toEqual({
        id: CARD_ID,
        turnUuid: "turn-1",
        sessionId: "sess-1",
        machine: "Mac-Mini",
        projectKey: "pantheon-harness",
        createdAt: T0,
        kind: "reply",
        title: "Done",
        tldrMasked: "TL;DR: all good",
        byteStart: 0,
        byteEnd: 100,
        toolCallCount: 2,
        thinkingChars: 40,
        needsYou: true,
        needsKind: "waiting",
        dismissedAt: null,
        purgeAfter: "2027-01-14T10:00:00.000Z",
        version: 3,
        updatedAt: T1,
        asksYou: false,
        options: [],
        answeredAt: null
      });
      expect(s.listSessions()).toHaveLength(1);
      expect(s.listSubmitLog(CARD_ID)).toEqual([]);
      // The F1 row takes the new fields through the ordinary paths (ruling T11-19: its `waiting` flag stays raised).
      expect(s.markAnswered(CARD_ID, T2)).toMatchObject({ needsYou: true, needsKind: "waiting", answeredAt: T2, version: 4 });
      s.close();

      // A second open finds the columns present and adds nothing (no duplicate-column error).
      const again = new SqliteConsoleStore(file);
      expect(columnNames(again, "console_card")).toEqual([...F1_CARD_COLUMNS, "asks_you", "options_json", "answered_at"]);
      expect(again.getCard(CARD_ID)).toMatchObject({ answeredAt: T2, version: 4 });
      const againIdx = (again as unknown as { db: Database.Database }).db.pragma("index_list(console_submit_log)") as { name: string; unique: number }[];
      expect(againIdx.find((i) => i.name === "idx_console_submit_log_key_kind")).toMatchObject({ unique: 1 });
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("SqliteConsoleStore F2 submit log", () => {
  it("submit log is INSERT-only in source", () => {
    const src = readFileSync(join(__dirname, "..", "src", "console", "store.ts"), "utf8");
    // Every INSERT statement for the table (to the end of its template literal) is a plain insert: no upsert clause.
    const inserts = src.match(/INSERT\s+INTO\s+console_submit_log[^`]*/gi) ?? [];
    expect(inserts.length).toBeGreaterThan(0);
    for (const stmt of inserts) expect(stmt).not.toMatch(/ON\s+CONFLICT/i);
    expect(src).not.toMatch(/UPDATE\s+console_submit_log/i);
    expect(src).not.toMatch(/DELETE\s+FROM\s+console_submit_log/i);
    expect(src).not.toMatch(/REPLACE\s+INTO\s+console_submit_log/i);
    expect(src).not.toMatch(/DROP\s+TABLE\s+(IF\s+EXISTS\s+)?console_submit_log/i);
  });

  it("triage 46 (DI-6): the table itself is append-only — a raw UPDATE or DELETE aborts with the trigger's message, the INSERT path still works, and a reopen keeps the triggers", () => {
    const dir = mkdtempSync(join(tmpdir(), "console-store-triggers-"));
    try {
      const file = join(dir, "c.db");
      const s = new SqliteConsoleStore(file);
      const row = s.appendSubmitLog(attempted());
      const db = (s as unknown as { db: Database.Database }).db;
      expect(() => db.prepare("UPDATE console_submit_log SET text_masked = 'changed' WHERE id = ?").run(row.id)).toThrow(/console_submit_log is append-only/);
      expect(() => db.prepare("DELETE FROM console_submit_log WHERE id = ?").run(row.id)).toThrow(/console_submit_log is append-only/);
      expect(() => db.prepare("DELETE FROM console_submit_log").run()).toThrow(/console_submit_log is append-only/);
      expect(s.findSubmitResult(IDEM)).toBeUndefined();
      expect(s.listSubmitLog(CARD_ID)).toEqual([row]);
      const result = s.appendSubmitLog({ ...attempted(), at: T1, rowKind: "result", outcome: "sent" });
      expect(s.findSubmitResult(IDEM)).toEqual(result);
      s.close();
      const again = new SqliteConsoleStore(file);
      const triggers = (again as unknown as { db: Database.Database }).db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'console_submit_log' ORDER BY name")
        .all() as { name: string }[];
      expect(triggers.map((t) => t.name)).toEqual(["console_submit_log_no_delete", "console_submit_log_no_update"]);
      expect(() => (again as unknown as { db: Database.Database }).db.prepare("DELETE FROM console_submit_log").run()).toThrow(/append-only/);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a second attempted row for one key is refused by the unique (key, row_kind) index and leaves one row", () => {
    const s = new SqliteConsoleStore();
    s.appendSubmitLog(attempted());
    expect(() => s.appendSubmitLog(attempted({ at: T1 }))).toThrow(/UNIQUE constraint failed/);
    // Triage 52: the route recognises the clash by better-sqlite3's error code, not by the message text.
    let clash: unknown;
    try {
      s.appendSubmitLog(attempted({ at: T1 }));
    } catch (e) {
      clash = e;
    }
    expect(clash).toMatchObject({ code: "SQLITE_CONSTRAINT_UNIQUE" });
    expect(s.listSubmitLog(CARD_ID)).toHaveLength(1);
    // The key's result row is the other kind and goes in; a second result for the key is refused as well.
    const r = s.appendSubmitLog({ ...attempted(), at: T1, rowKind: "result", outcome: "sent" });
    expect(() => s.appendSubmitLog({ ...attempted(), at: T2, rowKind: "result", outcome: "failed" })).toThrow(/UNIQUE constraint failed/);
    expect(s.listSubmitLog(CARD_ID).map((x) => x.rowKind)).toEqual(["result", "attempted"]);
    expect(s.findSubmitResult(IDEM)).toEqual(r);
  });

  it("attempted then result rows are both kept and replay finds the result", () => {
    const s = new SqliteConsoleStore();
    const card = s.upsertCard(face(), ASKS, 30, T0);
    expect(card.id).toBe(CARD_ID);
    const a = s.appendSubmitLog(attempted());
    expect(a).toEqual({
      id: a.id,
      at: T0,
      idempotencyKey: IDEM,
      rowKind: "attempted",
      outcome: null,
      reason: null,
      machine: "Mac-Mini",
      tmuxSession: "work",
      paneId: "%1",
      claudePid: 4242,
      sessionId: "sess-1",
      procStart: "1760605200",
      statusAtSend: "idle",
      cardId: CARD_ID,
      textMasked: "A1 — go ahead",
      paneTailHash: null,
      version: 1,
      createdAt: T0,
      updatedAt: T0,
      owner: null
    });
    expect(a.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    // In flight: only the attempted row exists, so a replay has nothing to return yet.
    expect(s.findSubmitResult(IDEM)).toBeUndefined();
    const r = s.appendSubmitLog({ ...attempted(), at: T1, rowKind: "result", outcome: "sent", paneTailHash: "ab".repeat(32) });
    expect(r).toMatchObject({ rowKind: "result", outcome: "sent", reason: null, paneTailHash: "ab".repeat(32), textMasked: "A1 — go ahead", createdAt: T1, updatedAt: T1 });
    expect(r.id).not.toBe(a.id);
    expect(s.listSubmitLog(CARD_ID)).toEqual([r, a]);
    expect(s.findSubmitResult(IDEM)).toEqual(r);
    expect(s.findSubmitResult(randomUUID())).toBeUndefined();
  });

  it("findSubmitResult returns the result row of its own key, a refusal included, with its reason", () => {
    const s = new SqliteConsoleStore();
    const other = randomUUID();
    s.appendSubmitLog(attempted());
    s.appendSubmitLog({ ...attempted(), at: T1, rowKind: "result", outcome: "refused_target_changed", reason: "session file missing" });
    s.appendSubmitLog(attempted({ idempotencyKey: other, at: T2 }));
    s.appendSubmitLog({ ...attempted({ idempotencyKey: other, at: T2 }), rowKind: "result", outcome: "failed", reason: "timed out" });
    expect(s.findSubmitResult(IDEM)).toMatchObject({ idempotencyKey: IDEM, outcome: "refused_target_changed", reason: "session file missing" });
    expect(s.findSubmitResult(other)).toMatchObject({ idempotencyKey: other, outcome: "failed", reason: "timed out" });
    expect(s.listSubmitLog(CARD_ID)).toHaveLength(4);
  });

  it("listSubmitLog is newest first, honours limit and throws RangeError on a bad limit", () => {
    const s = new SqliteConsoleStore();
    s.appendSubmitLog(attempted({ at: T0 }));
    s.appendSubmitLog({ ...attempted({ at: T1 }), rowKind: "result", outcome: "failed", reason: "timed out" });
    s.appendSubmitLog(attempted({ at: T2, idempotencyKey: randomUUID() }));
    s.appendSubmitLog(attempted({ at: T2, idempotencyKey: randomUUID(), cardId: "other-card" }));
    expect(s.listSubmitLog(CARD_ID).map((r) => [r.at, r.rowKind])).toEqual([[T2, "attempted"], [T1, "result"], [T0, "attempted"]]);
    expect(s.listSubmitLog(CARD_ID, 2).map((r) => r.at)).toEqual([T2, T1]);
    expect(s.listSubmitLog("other-card")).toHaveLength(1);
    expect(s.listSubmitLog("no-such-card")).toEqual([]);
    for (const bad of [0, -1, 1.5, Number.NaN]) expect(() => s.listSubmitLog(CARD_ID, bad)).toThrow(RangeError);
  });

  it("the retention sweep deletes expired cards and never a submit log row", () => {
    const s = new SqliteConsoleStore();
    s.upsertCard(face(), ASKS, 1, T0);
    s.appendSubmitLog(attempted());
    s.appendSubmitLog({ ...attempted(), at: T1, rowKind: "result", outcome: "sent" });
    expect(s.purgeExpired("2099-01-01T00:00:00.000Z")).toBe(1);
    expect(s.getCard(CARD_ID)).toBeUndefined();
    expect(s.listSubmitLog(CARD_ID)).toHaveLength(2);
    expect(s.findSubmitResult(IDEM)?.outcome).toBe("sent");
  });

  it("appendSubmitLog refuses a malformed idempotency key and an unknown outcome, writing nothing", () => {
    const s = new SqliteConsoleStore();
    for (const bad of ["", "not-a-uuid", IDEM.toUpperCase(), `${IDEM}\n`]) {
      expect(() => s.appendSubmitLog(attempted({ idempotencyKey: bad })), JSON.stringify(bad)).toThrow(RangeError);
    }
    expect(() => s.appendSubmitLog({ ...attempted(), rowKind: "result", outcome: "bogus" as SubmitLogOutcome })).toThrow(RangeError);
    expect(() => s.appendSubmitLog({ ...attempted(), rowKind: "result", outcome: "" as SubmitLogOutcome })).toThrow(RangeError);
    expect(s.listSubmitLog(CARD_ID)).toEqual([]);
  });

  it("the table refuses text_masked over 2 x SUBMIT_MAX_BYTES (bytes, not characters) and a row_kind / outcome mismatch", () => {
    const s = new SqliteConsoleStore();
    const db = (s as unknown as { db: Database.Database }).db;
    // Ruling T4-1b, restated (triage 47): a 4,096-byte submit grows at most 12/7 ≈ 1.714× under maskSecrets (≤ 7,022
    // bytes) and maskSubmitText only shrinks that, so the stored bound is twice the submit limit.
    const max = 2 * SUBMIT_MAX_BYTES;
    expect(max).toBe(8192);
    expect(() => s.appendSubmitLog(attempted({ textMasked: "x".repeat(max + 1) }))).toThrow(/CHECK/);
    // max / 2 + 1 = 4,097 characters, well under 8,192 characters, but 8,194 bytes: the bound counts bytes.
    expect(() => s.appendSubmitLog(attempted({ textMasked: "é".repeat(max / 2 + 1) }))).toThrow(/CHECK/);
    expect(s.appendSubmitLog(attempted({ textMasked: "é".repeat(max / 2) })).textMasked).toBe("é".repeat(max / 2));
    expect(s.appendSubmitLog(attempted({ idempotencyKey: randomUUID(), textMasked: "x".repeat(max) })).textMasked).toHaveLength(max);
    const rawInsert = (id: string, rowKind: string, outcome: string | null) =>
      db
        .prepare(
          "INSERT INTO console_submit_log (id, at, idempotency_key, row_kind, outcome, machine, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'Mac-Mini', 1, ?, ?)"
        )
        .run(id, T0, randomUUID(), rowKind, outcome, T0, T0);
    expect(() => rawInsert("r1", "result", null)).toThrow(/CHECK/);
    expect(() => rawInsert("a1", "attempted", "sent")).toThrow(/CHECK/);
    expect(() => rawInsert("x1", "bogus", null)).toThrow(/CHECK/);
    expect(() => rawInsert("x2", "bogus", "sent")).toThrow(/CHECK/);
    expect(s.listSubmitLog(CARD_ID)).toHaveLength(2);
  });

  it("a session-creation row carries a machine and tmux session but no card, text or pane", () => {
    const s = new SqliteConsoleStore();
    const key = randomUUID();
    const r = s.appendSubmitLog({ at: T0, idempotencyKey: key, rowKind: "result", outcome: "opened_shell", machine: "Mac-Mini", tmuxSession: "sh-Mac-Mini" });
    expect(r).toMatchObject({
      outcome: "opened_shell", machine: "Mac-Mini", tmuxSession: "sh-Mac-Mini", reason: null, paneId: null, claudePid: null,
      sessionId: null, procStart: null, statusAtSend: null, cardId: null, textMasked: null, paneTailHash: null
    });
    expect(s.findSubmitResult(key)).toEqual(r);
    // Ruling T11-12: the shell outcome is `opened_shell` (tmux cannot tell create from re-attach); the old word is gone.
    expect(() => s.appendSubmitLog({ at: T1, idempotencyKey: randomUUID(), rowKind: "result", outcome: "created_shell" as never, machine: "Mac-Mini" })).toThrow(/unknown outcome/);
    for (const outcome of ["created_session", "created_project", "refused_name", "refused_root"] as const) {
      expect(s.appendSubmitLog({ at: T1, idempotencyKey: randomUUID(), rowKind: "result", outcome, machine: "Mac-Mini", reason: "x" }).outcome).toBe(outcome);
    }
  });
});

describe("closing an ended project", () => {
  const ended = (sessionId: string, over: Partial<Omit<ConsoleSessionRow, "version" | "createdAt" | "updatedAt" | "closedAt">> = {}) =>
    session({ sessionId, endedAt: T1, ...over });
  const closedAtOf = (s: SqliteConsoleStore, sessionId: string, machine = "Mac-Mini"): string | null | undefined =>
    s.listSessions(machine).find((r) => r.sessionId === sessionId)?.closedAt;

  it("adds closed_at to a database created without it, and a second open is a no-op", () => {
    const dir = mkdtempSync(join(tmpdir(), "console-store-closed-"));
    try {
      const file = join(dir, "old.db");
      const raw = new Database(file);
      raw.exec(F1_SCHEMA);
      expect((raw.pragma("table_info(console_session)") as { name: string }[]).map((c) => c.name)).not.toContain("closed_at");
      raw.close();

      const first = new SqliteConsoleStore(file);
      const col = ((first as unknown as { db: Database.Database }).db.pragma("table_info(console_session)") as { name: string; type: string; notnull: number; dflt_value: string | null }[]).find(
        (c) => c.name === "closed_at"
      );
      expect(col).toMatchObject({ type: "TEXT", notnull: 0, dflt_value: null });
      first.close();
      expect(() => new SqliteConsoleStore(file).close()).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("marks only the ended sessions of that machine and project", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    s.upsertSession(ended("b"), T0);
    s.upsertSession(ended("c", { projectKey: "other" }), T0);
    s.upsertSession(ended("d", { machine: "Linux-Dev" }), T0);
    expect(s.closeProject("Mac-Mini", "proj", T2)).toEqual({ outcome: "closed", sessions: 2 });
    expect(closedAtOf(s, "a")).toBe(T2);
    expect(closedAtOf(s, "b")).toBe(T2);
    expect(closedAtOf(s, "c")).toBeNull();
    expect(closedAtOf(s, "d", "Linux-Dev")).toBeNull();
  });

  it("refuses while a session of the project is live, and marks nothing", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    s.upsertSession(session({ sessionId: "b" }), T0);
    expect(s.closeProject("Mac-Mini", "proj", T2)).toEqual({ outcome: "live" });
    expect(closedAtOf(s, "a")).toBeNull();
  });

  it("answers unknown for a machine and project with no session", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    expect(s.closeProject("Mac-Mini", "nope", T2)).toEqual({ outcome: "unknown" });
    expect(s.closeProject("Linux-Dev", "proj", T2)).toEqual({ outcome: "unknown" });
  });

  it("a second close marks nothing and keeps the first time", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    expect(s.closeProject("Mac-Mini", "proj", T1)).toEqual({ outcome: "closed", sessions: 1 });
    expect(s.closeProject("Mac-Mini", "proj", T2)).toEqual({ outcome: "closed", sessions: 0 });
    expect(closedAtOf(s, "a")).toBe(T1);
  });

  it("listOpenSessions leaves out closed sessions and keeps what was not closed", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    s.upsertSession(ended("c", { projectKey: "other" }), T0);
    s.upsertSession(session({ sessionId: "live", projectKey: "busy" }), T0);
    s.closeProject("Mac-Mini", "proj", T2);
    expect(s.listOpenSessions().map((r) => r.sessionId).sort()).toEqual(["c", "live"]);
    expect(s.listSessions().map((r) => r.sessionId).sort()).toEqual(["a", "c", "live"]);
  });

  it("a closed session seen alive again is listed again with its cards, and the mark is cleared", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    s.upsertCard(face({ sessionId: "a", projectKey: "proj" }), ASKS, 90, T0);
    s.closeProject("Mac-Mini", "proj", T1);
    expect(s.listCards({ openOnly: true })).toEqual([]);
    s.upsertSession(session({ sessionId: "a" }), T2);
    expect(s.listOpenSessions().map((r) => r.sessionId)).toEqual(["a"]);
    expect(s.listCards({ openOnly: true, needsYouOnly: true })).toHaveLength(1);
    expect(closedAtOf(s, "a")).toBeNull();
  });

  it("a closed session that is resumed and ends again stays on show until it is closed again (review finding 1)", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    s.upsertCard(face({ sessionId: "a", projectKey: "proj" }), NO_NEEDS, 90, T0);
    s.closeProject("Mac-Mini", "proj", T1);
    s.upsertSession(session({ sessionId: "a" }), T2); // claude --resume keeps the session id
    s.markEnded("Mac-Mini", "a", T2);
    expect(s.listOpenSessions().map((r) => r.sessionId)).toEqual(["a"]);
    expect(s.listCards({ openOnly: true })).toHaveLength(1);
    expect(s.closeProject("Mac-Mini", "proj", T2)).toEqual({ outcome: "closed", sessions: 1 });
    expect(s.listOpenSessions()).toEqual([]);
  });

  it("a resumed session that moves to another project does not carry the mark there", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    s.closeProject("Mac-Mini", "proj", T1);
    s.upsertSession(session({ sessionId: "a", projectKey: "other" }), T2);
    s.markEnded("Mac-Mini", "a", T2);
    expect(s.listOpenSessions().map((r) => `${r.projectKey}:${r.sessionId}`)).toEqual(["other:a"]);
  });

  it("an upsert of a session that is already ended keeps the mark", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    s.closeProject("Mac-Mini", "proj", T1);
    s.upsertSession(ended("a"), T2);
    expect(closedAtOf(s, "a")).toBe(T1);
    expect(s.listOpenSessions()).toEqual([]);
  });

  it("listCards with openOnly hides by machine and session together: the same session id on another machine keeps its cards", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("same"), T0);
    s.upsertSession(session({ sessionId: "same", machine: "Linux-Dev" }), T0);
    s.upsertCard(face({ sessionId: "same", projectKey: "proj", machine: "Linux-Dev", turnUuid: "other-machine" }), NO_NEEDS, 90, T0);
    s.closeProject("Mac-Mini", "proj", T1);
    expect(s.listCards({ openOnly: true }).map((c) => c.machine)).toEqual(["Linux-Dev"]);
  });

  it("a new session in a closed project is listed, and the closed one stays out", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    s.closeProject("Mac-Mini", "proj", T1);
    s.upsertSession(session({ sessionId: "new" }), T2);
    expect(s.listOpenSessions().map((r) => r.sessionId)).toEqual(["new"]);
  });

  it("listCards with openOnly leaves out a closed session's cards, a needs-you card included, without spending the limit on them", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("gone"), T0);
    s.upsertSession(session({ sessionId: "live", projectKey: "busy" }), T0);
    for (const n of [1, 2]) s.upsertCard(face({ sessionId: "live", projectKey: "busy", turnUuid: `l${n}`, createdAt: T0 }), NO_NEEDS, 90, T0);
    s.upsertCard(face({ sessionId: "gone", projectKey: "proj", turnUuid: "g1", createdAt: T2 }), NO_NEEDS, 90, T0);
    s.upsertCard(face({ sessionId: "gone", projectKey: "proj", turnUuid: "g2", createdAt: T2 }), NO_NEEDS, 90, T0);
    s.upsertCard(face({ sessionId: "gone", projectKey: "proj", turnUuid: "g3", createdAt: T2 }), ASKS, 90, T0);
    s.closeProject("Mac-Mini", "proj", T2);
    expect(s.listCards({ openOnly: true }, 2).map((c) => c.sessionId)).toEqual(["live", "live"]);
    expect(s.listCards({ openOnly: true, needsYouOnly: true })).toEqual([]);
    expect(s.listCards({}, 10)).toHaveLength(5);
  });

  it("listCards with openOnly keeps the cards of an ended session that was not closed", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(ended("a"), T0);
    s.upsertCard(face({ sessionId: "a", projectKey: "proj" }), ASKS, 90, T0);
    expect(s.listCards({ openOnly: true })).toHaveLength(1);
  });
});

/**
 * `console_submit_log` as the store wrote it before identity slice 1 (HEAD 95cfe26 `src/console/store.ts`, `SCHEMA`,
 * with the 8192-byte bound written out): no `owner` column.
 */
const PRE_SLICE1_SUBMIT_LOG_DDL = `
CREATE TABLE IF NOT EXISTS console_submit_log (
  id              TEXT PRIMARY KEY,
  at              TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  row_kind        TEXT NOT NULL,
  outcome         TEXT,
  reason          TEXT,
  machine         TEXT NOT NULL,
  tmux_session    TEXT,
  pane_id         TEXT,
  claude_pid      INTEGER,
  session_id      TEXT,
  proc_start      TEXT,
  status_at_send  TEXT,
  card_id         TEXT,
  text_masked     TEXT CHECK (text_masked IS NULL OR length(CAST(text_masked AS BLOB)) <= 8192),
  pane_tail_hash  TEXT,
  version         INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  CHECK ((row_kind = 'attempted' AND outcome IS NULL) OR (row_kind = 'result' AND outcome IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_console_submit_log_key_kind ON console_submit_log (idempotency_key, row_kind);
CREATE INDEX IF NOT EXISTS idx_console_submit_log_card ON console_submit_log (card_id);
CREATE TRIGGER IF NOT EXISTS console_submit_log_no_update BEFORE UPDATE ON console_submit_log
BEGIN SELECT RAISE(ABORT, 'console_submit_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS console_submit_log_no_delete BEFORE DELETE ON console_submit_log
BEGIN SELECT RAISE(ABORT, 'console_submit_log is append-only'); END;
`;

describe("SqliteConsoleStore — the project record (identity slice 1)", () => {
  const PID_A = "11111111-1111-4111-8111-111111111111";
  const PID_B = "22222222-2222-4222-8222-222222222222";
  const PID_C = "33333333-3333-4333-8333-333333333333";
  const PID_D = "44444444-4444-4444-8444-444444444444";
  const BASE = "/Users/karl/AI_Users/karl/Claude";

  type PendingProject = Parameters<SqliteConsoleStore["insertPendingProject"]>[0];
  const pending = (over: Partial<PendingProject> = {}): PendingProject => ({
    projectId: PID_A,
    owner: "karl",
    machine: "Mac-Mini",
    aiSystem: "Claude",
    name: "Game_shelf",
    nameKey: "gameshelf",
    path: `${BASE}/Game_shelf`,
    origin: "created",
    at: T0,
    ...over
  });
  const namesOf = (rows: readonly ConsoleProjectRow[]): string[] => rows.map((r) => r.name);

  it("insertPendingProject stores a pending row with its owner and returns it", () => {
    const s = new SqliteConsoleStore();
    const row = s.insertPendingProject(pending());
    expect(row).toEqual({
      projectId: PID_A,
      owner: "karl",
      machine: "Mac-Mini",
      aiSystem: "Claude",
      name: "Game_shelf",
      nameKey: "gameshelf",
      path: `${BASE}/Game_shelf`,
      origin: "created",
      state: "pending",
      version: 1,
      createdAt: T0,
      updatedAt: T0
    });
    expect(s.listProjects("karl", "Mac-Mini")).toEqual([row]);
  });

  it("an adopted project is recorded with that origin", () => {
    const s = new SqliteConsoleStore();
    expect(s.insertPendingProject(pending({ origin: "adopted" })).origin).toBe("adopted");
  });

  it("a second project whose name differs only by case, '_' or '-' is refused: one name key per owner, machine and AI system [Review Focus 3]", () => {
    const s = new SqliteConsoleStore();
    s.insertPendingProject(pending());
    expect(() => s.insertPendingProject(pending({ projectId: PID_B, name: "game-shelf", nameKey: "gameshelf", path: `${BASE}/game-shelf` }))).toThrow(ProjectNameTakenError);
    expect(namesOf(s.listProjects("karl", "Mac-Mini"))).toEqual(["Game_shelf"]);
  });

  it("a ready project holds its name key as a pending one does", () => {
    const s = new SqliteConsoleStore();
    s.insertPendingProject(pending());
    expect(s.markProjectReady(PID_A, T1)).toBe(true);
    expect(() => s.insertPendingProject(pending({ projectId: PID_B, name: "GAMESHELF", nameKey: "gameshelf", path: `${BASE}/GAMESHELF` }))).toThrow(ProjectNameTakenError);
  });

  it("the same path on the machine is refused, whatever the name key", () => {
    const s = new SqliteConsoleStore();
    s.insertPendingProject(pending());
    expect(() => s.insertPendingProject(pending({ projectId: PID_B, owner: "alden", name: "Other", nameKey: "other" }))).toThrow(ProjectNameTakenError);
    expect(s.listProjects("alden", "Mac-Mini")).toEqual([]);
  });

  it("the same name key is allowed on another machine, for another owner and in another AI system", () => {
    const s = new SqliteConsoleStore();
    s.insertPendingProject(pending());
    s.insertPendingProject(pending({ projectId: PID_B, machine: "Linux-Dev", path: "/development/AI_Users/karl/Claude/Game_shelf" }));
    s.insertPendingProject(pending({ projectId: PID_C, owner: "alden", path: "/Users/alden/AI_Users/alden/Claude/Game_shelf" }));
    s.insertPendingProject(pending({ projectId: PID_D, aiSystem: "Codex", path: "/Users/karl/AI_Users/karl/Codex/Game_shelf" }));
    expect(s.listProjects("karl", "Mac-Mini").map((r) => r.projectId).sort()).toEqual([PID_A, PID_D]);
    expect(s.listProjects("karl", "Linux-Dev").map((r) => r.projectId)).toEqual([PID_B]);
    expect(s.listProjects("alden", "Mac-Mini").map((r) => r.projectId)).toEqual([PID_C]);
  });

  it("ProjectNameTakenError carries fixed text: never the name, the path or the database's own words", () => {
    const s = new SqliteConsoleStore();
    s.insertPendingProject(pending());
    let thrown: unknown;
    try {
      s.insertPendingProject(pending({ projectId: PID_B }));
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ProjectNameTakenError);
    expect((thrown as Error).message).toBe("a project with that name or path is already recorded");
    expect((thrown as Error).name).toBe("ProjectNameTakenError");
  });

  it("a repeated project id is not a name clash: the database's own error comes through", () => {
    const s = new SqliteConsoleStore();
    s.insertPendingProject(pending());
    let thrown: unknown;
    try {
      s.insertPendingProject(pending({ name: "Other", nameKey: "other", path: `${BASE}/Other` }));
    } catch (err) {
      thrown = err;
    }
    expect(thrown).not.toBeInstanceOf(ProjectNameTakenError);
    expect(thrown).toMatchObject({ code: "SQLITE_CONSTRAINT_PRIMARYKEY" });
    expect(namesOf(s.listProjects("karl", "Mac-Mini"))).toEqual(["Game_shelf"]);
  });

  it("markProjectReady turns a pending row ready once and raises its version; a second call changes nothing", () => {
    const s = new SqliteConsoleStore();
    s.insertPendingProject(pending());
    expect(s.markProjectReady(PID_A, T1)).toBe(true);
    expect(s.listProjects("karl", "Mac-Mini")).toEqual([expect.objectContaining({ projectId: PID_A, state: "ready", version: 2, createdAt: T0, updatedAt: T1 })]);
    expect(s.markProjectReady(PID_A, T2)).toBe(false);
    expect(s.listProjects("karl", "Mac-Mini")).toEqual([expect.objectContaining({ state: "ready", version: 2, updatedAt: T1 })]);
    expect(s.markProjectReady(PID_B, T2)).toBe(false);
  });

  it("deletePendingProject removes a pending row; a ready row stays and the call answers false", () => {
    const s = new SqliteConsoleStore();
    s.insertPendingProject(pending());
    s.insertPendingProject(pending({ projectId: PID_B, name: "Atlas", nameKey: "atlas", path: `${BASE}/Atlas` }));
    s.markProjectReady(PID_B, T1);
    expect(s.deletePendingProject(PID_A)).toBe(true);
    expect(s.deletePendingProject(PID_A)).toBe(false);
    expect(s.deletePendingProject(PID_B)).toBe(false);
    expect(s.listProjects("karl", "Mac-Mini")).toEqual([expect.objectContaining({ projectId: PID_B, state: "ready" })]);
  });

  it("after a pending row is deleted its name and its path can be used again", () => {
    const s = new SqliteConsoleStore();
    s.insertPendingProject(pending());
    s.deletePendingProject(PID_A);
    expect(s.insertPendingProject(pending({ projectId: PID_B, at: T1 }))).toMatchObject({ projectId: PID_B, state: "pending", createdAt: T1 });
  });

  it("listProjects answers one owner's projects on one machine, ordered by name key and then by name", () => {
    const s = new SqliteConsoleStore();
    s.insertPendingProject(pending({ projectId: PID_A, name: "game-shelf", nameKey: "gameshelf", aiSystem: "Codex", path: "/Users/karl/AI_Users/karl/Codex/game-shelf" }));
    s.insertPendingProject(pending({ projectId: PID_B, name: "Zeta", nameKey: "zeta", path: `${BASE}/Zeta` }));
    s.insertPendingProject(pending({ projectId: PID_C, name: "Game_shelf", nameKey: "gameshelf", path: `${BASE}/Game_shelf` }));
    s.insertPendingProject(pending({ projectId: PID_D, name: "atlas", nameKey: "atlas", path: `${BASE}/atlas` }));
    s.insertPendingProject(pending({ projectId: "55555555-5555-4555-8555-555555555555", owner: "alden", name: "Hidden", nameKey: "hidden", path: `${BASE}/Hidden` }));
    s.insertPendingProject(pending({ projectId: "66666666-6666-4666-8666-666666666666", machine: "Linux-Dev", name: "Elsewhere", nameKey: "elsewhere", path: "/development/Elsewhere" }));
    // Same key "gameshelf" twice (two AI systems): "Game_shelf" sorts before "game-shelf" (capital G is the lower code unit).
    expect(namesOf(s.listProjects("karl", "Mac-Mini"))).toEqual(["atlas", "Game_shelf", "game-shelf", "Zeta"]);
    expect(s.listProjects("karl", "nowhere")).toEqual([]);
  });

  it("the table refuses an origin or a state outside its vocabulary", () => {
    const s = new SqliteConsoleStore();
    const db = (s as unknown as { db: Database.Database }).db;
    const rawInsert = (id: string, origin: string, state: string) =>
      db
        .prepare(
          "INSERT INTO console_project (project_id, owner, machine, ai_system, name, name_key, path, origin, state, version, created_at, updated_at) VALUES (?, 'karl', 'Mac-Mini', 'Claude', ?, ?, ?, ?, ?, 1, ?, ?)"
        )
        .run(id, id, id, `/x/${id}`, origin, state, T0, T0);
    expect(() => rawInsert("p1", "copied", "pending")).toThrow(/CHECK/);
    expect(() => rawInsert("p2", "created", "done")).toThrow(/CHECK/);
    expect(() => rawInsert("p3", "adopted", "ready")).not.toThrow();
    expect(() => s.insertPendingProject(pending({ origin: "copied" as never }))).toThrow(/CHECK/);
  });

  it("a database written before this slice gains console_project and the owner column and keeps its rows; a second open adds nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "console-store-slice1-"));
    try {
      const file = join(dir, "today.db");
      const raw = new Database(file);
      raw.exec(F1_SCHEMA);
      raw.exec("ALTER TABLE console_card ADD COLUMN asks_you INTEGER NOT NULL DEFAULT 0");
      raw.exec("ALTER TABLE console_card ADD COLUMN options_json TEXT NOT NULL DEFAULT '[]'");
      raw.exec("ALTER TABLE console_card ADD COLUMN answered_at TEXT");
      raw.exec("ALTER TABLE console_session ADD COLUMN closed_at TEXT");
      raw.exec(PRE_SLICE1_SUBMIT_LOG_DDL);
      raw
        .prepare(
          `INSERT INTO console_submit_log (id, at, idempotency_key, row_kind, outcome, reason, machine, tmux_session, version, created_at, updated_at)
           VALUES ('old-row', ?, ?, 'result', 'created_session', NULL, 'Mac-Mini', 'work', 1, ?, ?)`
        )
        .run(T0, IDEM, T0, T0);
      const before = (raw.pragma("table_info(console_submit_log)") as { name: string }[]).map((c) => c.name);
      expect(before).not.toContain("owner");
      expect(raw.prepare("SELECT name FROM sqlite_master WHERE name = 'console_project'").get()).toBeUndefined();
      raw.close();

      const s = new SqliteConsoleStore(file);
      const db = (s as unknown as { db: Database.Database }).db;
      const logCols = db.pragma("table_info(console_submit_log)") as { name: string; type: string; notnull: number; dflt_value: string | null }[];
      expect(logCols.map((c) => c.name)).toEqual([...before, "owner"]);
      expect(logCols.find((c) => c.name === "owner")).toMatchObject({ type: "TEXT", notnull: 0, dflt_value: null });
      expect(columnNames(s, "console_project")).toEqual([
        "project_id", "owner", "machine", "ai_system", "name", "name_key", "path", "origin", "state", "version", "created_at", "updated_at"
      ]);
      const indexes = db.pragma("index_list(console_project)") as { name: string; unique: number }[];
      expect(indexes.find((i) => i.name === "idx_console_project_name")).toMatchObject({ unique: 1 });
      expect(indexes.find((i) => i.name === "idx_console_project_path")).toMatchObject({ unique: 1 });
      // The row written before the slice is still there, unchanged, and reads back without an owner.
      expect(s.findSubmitResult(IDEM)).toMatchObject({ id: "old-row", outcome: "created_session", machine: "Mac-Mini", tmuxSession: "work", owner: null, at: T0 });
      // The append-only triggers survived the added column, and new rows go in through the ordinary path.
      expect(() => db.prepare("UPDATE console_submit_log SET owner = 'karl' WHERE id = 'old-row'").run()).toThrow(/console_submit_log is append-only/);
      const key = randomUUID();
      expect(s.appendSubmitLog({ at: T1, idempotencyKey: key, rowKind: "result", outcome: "project_created", machine: "Mac-Mini", owner: "karl" })).toMatchObject({ owner: "karl", outcome: "project_created" });
      expect(s.insertPendingProject(pending())).toMatchObject({ state: "pending" });
      s.close();

      const again = new SqliteConsoleStore(file);
      expect(columnNames(again, "console_submit_log")).toEqual([...before, "owner"]);
      expect(again.listProjects("karl", "Mac-Mini")).toHaveLength(1);
      expect(again.findSubmitResult(key)).toMatchObject({ owner: "karl" });
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("appendSubmitLog stores the owner and each of the four project outcomes; a row without an owner reads null", () => {
    const s = new SqliteConsoleStore();
    for (const outcome of ["project_created", "project_created_uncommitted", "project_adopted", "refused_name_taken"] as const) {
      const key = randomUUID();
      const attemptedRow = s.appendSubmitLog({ at: T0, idempotencyKey: key, rowKind: "attempted", machine: "Mac-Mini", owner: "karl" });
      expect(attemptedRow).toMatchObject({ rowKind: "attempted", outcome: null, owner: "karl" });
      const result = s.appendSubmitLog({ at: T1, idempotencyKey: key, rowKind: "result", outcome, machine: "Mac-Mini", owner: "karl" });
      expect(result).toMatchObject({ rowKind: "result", outcome, owner: "karl", machine: "Mac-Mini" });
      expect(s.findSubmitResult(key)).toEqual(result);
    }
    expect(s.appendSubmitLog(attempted()).owner).toBeNull();
  });

  it("an outcome that only resembles a project outcome is still a RangeError and writes nothing", () => {
    const s = new SqliteConsoleStore();
    const key = randomUUID();
    for (const bad of ["project_create", "project_created ", "PROJECT_CREATED", "refused_name_take"]) {
      expect(() => s.appendSubmitLog({ at: T0, idempotencyKey: key, rowKind: "result", outcome: bad as SubmitLogOutcome, machine: "Mac-Mini", owner: "karl" }), bad).toThrow(RangeError);
    }
    expect(s.findSubmitResult(key)).toBeUndefined();
  });
});

describe("lastSessionByFolder (review finding R1-6)", () => {
  it("gives the newest last-seen time of each folder on one machine, however many newer sessions there are elsewhere", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(session({ sessionId: "old-1", cwd: "/Users/karl/AI_Users/karl/Claude/Project-B", lastSeenAt: T0 }), T0);
    s.upsertSession(session({ sessionId: "old-2", cwd: "/Users/karl/AI_Users/karl/Claude/Project-B", lastSeenAt: T1 }), T1);
    // 501 newer sessions in another folder: the list's cap of 500 no longer reaches the two above.
    for (let i = 0; i < 501; i++) s.upsertSession(session({ sessionId: `new-${i}`, cwd: "/Users/karl/proj", lastSeenAt: T2 }), T2);
    expect(s.listSessions("Mac-Mini").some((r) => r.cwd.endsWith("/Project-B"))).toBe(false);
    const last = s.lastSessionByFolder("Mac-Mini", "sh-");
    expect(last.get("/Users/karl/AI_Users/karl/Claude/Project-B")).toBe(T1);
    expect(last.get("/Users/karl/proj")).toBe(T2);
    expect(last.size).toBe(2);
  });

  it("leaves out another machine's sessions and the sessions whose tmux name starts with the given prefix", () => {
    const s = new SqliteConsoleStore();
    s.upsertSession(session({ sessionId: "a", cwd: "/p/one", lastSeenAt: T0 }), T0);
    s.upsertSession(session({ sessionId: "b", cwd: "/p/two", tmuxSession: "sh-Mac-Mini", lastSeenAt: T1 }), T1);
    s.upsertSession(session({ sessionId: "c", cwd: "/p/three", machine: "Linux-Dev", lastSeenAt: T2 }), T2);
    // A name that merely contains the prefix further in is a project's session: only its first characters are compared.
    s.upsertSession(session({ sessionId: "d", cwd: "/p/four", tmuxSession: "wash-day", lastSeenAt: T1 }), T1);
    expect([...s.lastSessionByFolder("Mac-Mini", "sh-")].sort()).toEqual([["/p/four", T1], ["/p/one", T0]]);
    expect([...s.lastSessionByFolder("Linux-Dev", "sh-")]).toEqual([["/p/three", T2]]);
    expect(s.lastSessionByFolder("Nowhere", "sh-").size).toBe(0);
  });
});
