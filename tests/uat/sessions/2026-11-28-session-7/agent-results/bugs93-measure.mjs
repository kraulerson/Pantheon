// BUGS #93 evidence: how much of a collapsed card's mark ("! WAITING FOR YOU" / "REPLY") and age is visible, by
// window width and project-name length, in real headless Chrome. Reads the BUILT page (dist), changes nothing.
// usage: node bugs93-measure.mjs <control-plane dir> <playwright-core dir>
const [cpDir, pwDir] = process.argv.slice(2);
const fileUrl = (p) => "file://" + encodeURI(p);
const { renderConsolePage } = await import(fileUrl(`${cpDir}/dist/http/console-page.js`));
const pw = await import(fileUrl(`${pwDir}/index.mjs`));
const chromium = pw.chromium ?? pw.default.chromium;

const LONG = "pantheon-harness-worktree-console-cards-collapse-to-one-line-and-more";
const lengths = [8, 16, 24, 32, 40, 48, 56, 69];
const now = Date.now();
const iso = (msAgo) => new Date(now - msAgo).toISOString();
const hex = (n) => n.toString(16).padStart(32, "0");
const sessions = [], cards = [];
lengths.forEach((len, i) => {
  const key = LONG.slice(0, len);
  sessions.push({
    machine: "probe-m1", tmuxSession: key, paneId: "%" + (i + 1), claudePid: 4000 + i, sessionId: "s-" + key, procStart: iso(3600e3), projectKey: key, reachable: true,
    status: "waiting", waitingFor: "pick", state: "needs_you", stateReason: "pick", transcriptOffset: 0, transcriptSize: 0,
    lastSeenAt: iso(5e3), endedAt: null, version: 1, createdAt: iso(3600e3), updatedAt: iso(5e3)
  });
  const base = { machine: "probe-m1", projectKey: key, sessionId: "s-" + key, kind: "reply", tldrMasked: "TL;DR of " + len, byteStart: 0, byteEnd: 100, toolCallCount: 0, thinkingChars: 0,
    asksYou: false, options: [], answeredAt: null, dismissedAt: null, purgeAfter: iso(-90 * 86400e3), version: 1 };
  // newest card needs the operator; an older plain reply sits under it
  cards.push({ ...base, id: hex(i * 2 + 1), turnUuid: "t" + (i * 2 + 1), createdAt: iso((10 + i) * 60e3), updatedAt: iso((10 + i) * 60e3), title: "needs you, key of " + len + " characters", needsYou: true, needsKind: "waiting" });
  cards.push({ ...base, id: hex(i * 2 + 2), turnUuid: "t" + (i * 2 + 2), createdAt: iso((40 + i) * 60e3), updatedAt: iso((40 + i) * 60e3), title: "older reply, key of " + len + " characters", needsYou: false, needsKind: null });
});
const state = {
  machines: [{ machine: "probe-m1", state: "ok", since: iso(3600e3), ignoredLines: 0, problems: [], turnsTooLong: 0, turnsTooLongBySession: {}, storeErrors: 0, skippedTicks: 0 }],
  sessions, cards, settings: { pollSeconds: 5, allTabAreas: [], projects: {} }
};
const html = renderConsolePage({ base: "", loginEnabled: false });

const browser = await chromium.launch({ channel: "chrome", headless: true });
const out = [];
for (const width of [1728, 1440, 1280, 1024, 900, 861, 860, 840, 820, 800, 780, 761, 760, 600, 390]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/console") return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    if (u.pathname === "/console/api/state") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(state) });
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("http://harness.test/console");
  await page.waitForSelector("[data-card]");
  await page.click("[data-fold-all]"); // every card one line
  const rows = await page.evaluate(() => {
    const visible = (el, clipEl) => {
      const r = el.getBoundingClientRect(), c = clipEl.getBoundingClientRect();
      const w = Math.max(0, Math.min(r.right, c.right) - Math.max(r.left, c.left));
      return [Math.round(w), Math.round(r.width)];
    };
    return [...document.querySelectorAll("[data-card][data-collapsed]")].map((card) => {
      const head = card.querySelector(".head"), kind = card.querySelector("[data-kind-label]"), age = card.querySelector("[data-age] .age"), tag = card.querySelector(".tag");
      // what is really shown is clipped by the head (if it clips) AND by the card
      const clipHead = getComputedStyle(head).overflowX !== "visible";
      const k1 = visible(kind, card), k2 = clipHead ? visible(kind, head) : k1;
      const a1 = visible(age, card), a2 = clipHead ? visible(age, head) : a1;
      return { needs: card.hasAttribute("data-needs-you"), mark: kind.textContent, nameLen: tag.textContent.trim().length - 2,
        markVisible: Math.min(k1[0], k2[0]), markWidth: k1[1], ageVisible: Math.min(a1[0], a2[0]), ageWidth: a1[1],
        tagVisible: visible(tag, card)[0], overflowX: document.documentElement.scrollWidth - innerWidth, cardH: Math.round(card.getBoundingClientRect().height) };
    });
  });
  out.push({ width, rows });
  await page.close();
}
await browser.close();

let bad = 0;
for (const { width, rows } of out) {
  const needs = rows.filter((r) => r.needs), plain = rows.filter((r) => !r.needs);
  const fmt = (list) => list.map((r) => `${r.nameLen}:${r.markVisible}/${r.markWidth}+age${r.ageVisible}/${r.ageWidth}`).join("  ");
  console.log(`width ${width}  overflowX ${rows[0].overflowX}  line heights ${[...new Set(rows.map((r) => r.cardH))].join(",")}`);
  console.log(`  needs-you (name:mark visible/width + age): ${fmt(needs)}`);
  console.log(`  plain reply                              : ${fmt(plain)}`);
  for (const r of rows) if (r.markVisible < r.markWidth || r.ageVisible < r.ageWidth || r.overflowX > 0) bad++;
}
console.log(bad === 0 ? "RESULT: every mark and age fully visible, no sideways overflow" : `RESULT: ${bad} lines with a cut mark or age, or sideways overflow`);
process.exit(bad === 0 ? 0 : 1);
