// BUGS #99 check: the real ManagedTerminal + attachSocket (dist), the real browser client (dist) and a real xterm in
// headless Chrome, against a local tmux instead of an SSH session. The broker side drops the WebSocket; the page
// must reconnect by itself, keep its screen, and send nothing to the shell that nobody typed (BUGS #96).
// usage: node bugs99-reconnect.mjs <control-plane dir> <playwright-core dir> <tmux conf>
import http from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [cpDir, pwDir, tmuxConf] = process.argv.slice(2);
const fileUrl = (p) => "file://" + encodeURI(p);
const gw = await import(fileUrl(`${cpDir}/dist/devmachine/terminal-gateway.js`));
const client = await import(fileUrl(`${cpDir}/dist/http/terminal-client.js`));
const wsMod = await import(fileUrl(`${cpDir}/node_modules/ws/wrapper.mjs`));
const pw = await import(fileUrl(`${pwDir}/index.mjs`));
const chromium = pw.chromium ?? pw.default.chromium;

const SOCK = "bugs99";
const TMUX = ["-L", SOCK, "-f", tmuxConf];
const show = (s) => JSON.stringify(s);
let phase = "boot";
const frames = [];
const dials = [];
const children = [];
const serverSockets = [];
const muted = new Set(); // sockets that have gone silent in both directions without closing: a dead link nobody announced
let n = 0;

function ptySession() {
  const child = spawn("python3", ["-c", "import pty,sys; pty.spawn(sys.argv[1:])", "tmux", ...TMUX, "new-session", "-A", "-s", "sh-repro"], {
    env: { ...process.env, TERM: "xterm-256color" },
    stdio: ["pipe", "pipe", "inherit"]
  });
  children.push(child);
  return {
    write: (d) => child.stdin.write(d),
    onData: (cb) => child.stdout.on("data", cb),
    onClose: (cb) => child.on("close", cb),
    resize: () => {},
    close: () => child.kill()
  };
}

const xtermJs = readFileSync(`${cpDir}/node_modules/@xterm/xterm/lib/xterm.js`, "utf8");
const fitJs = readFileSync(`${cpDir}/node_modules/@xterm/addon-fit/lib/addon-fit.js`, "utf8");
const page = (port) => `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="t" style="width:900px;height:500px"></div>
<script src="/xterm.js"></script><script src="/fit.js"></script>
<script>
${client.TERMINAL_ADDONS_JS}
${client.TERMINAL_CLIPBOARD_JS}
${client.TERMINAL_OPEN_JS}
window.statuses = []; window.ids = [];
window.h = pantheonOpenTerminal(document.getElementById('t'), 'ws://127.0.0.1:${port}/ws',
  { label: 'repro', status: function (s, t) { window.statuses.push(t); }, onReady: function (id) { window.ids.push(id); } });
</script></body></html>`;

const registry = new gw.TerminalRegistry();
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/xterm.js") { res.setHeader("content-type", "text/javascript"); res.end(xtermJs); }
  else if (u.pathname === "/fit.js") { res.setHeader("content-type", "text/javascript"); res.end(fitJs); }
  else if (u.pathname === "/ws") { res.statusCode = 404; res.end(); } // the signed-out probe: a plain GET, as the route answers it
  else { res.setHeader("content-type", "text/html"); res.end(page(server.address().port)); }
});
const wss = new wsMod.WebSocketServer({ server, path: "/ws" });
wss.on("connection", (ws, req) => {
  // The route's own logic (src/http/routes/terminal.ts): reattach when the id is live, honour `from` only then.
  const q = new URL(req.url, "http://x").searchParams;
  dials.push(req.url);
  const id = q.get("session");
  const existing = id ? registry.get(id) : undefined;
  const term = existing && !existing.isClosed ? existing : registry.register("t-" + ++n, ptySession());
  const from = term === existing && /^\d{1,15}$/.test(q.get("from") ?? "") ? Number(q.get("from")) : undefined;
  serverSockets.push(ws);
  ws.send(JSON.stringify({ t: "ready", id: term.id, pos: term.startPosition(from), hb: gw.HEARTBEAT_MS }));
  gw.attachSocket({
    send: (d) => { if (!muted.has(ws) && ws.readyState === 1) ws.send(d); },
    onMessage: (cb) => ws.on("message", (raw) => { if (muted.has(ws)) return; const s = raw.toString(); frames.push({ phase, s }); cb(s); }),
    onClose: (cb) => ws.on("close", cb),
    close: () => ws.close()
  }, term, from);
  console.log(`[broker] ${term === existing ? "REATTACH to" : "NEW terminal"} ${term.id}  url=${req.url}`);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pane = () => execFileSync("tmux", ["-L", SOCK, "capture-pane", "-p", "-t", "sh-repro"], { encoding: "utf8" }).split("\n").filter((l) => l.trim() !== "");
const clients = () => execFileSync("tmux", ["-L", SOCK, "list-clients"], { encoding: "utf8" }).trim().split("\n").filter(Boolean).length;
const report = async (p, name) => {
  const mine = frames.filter((f) => f.phase === name && !f.s.startsWith('{"t":"r"'));
  console.log(`\n=== ${name}: ${mine.length} input frame(s) from the page ===`);
  for (const f of mine) console.log("  " + show(f.s));
  console.log("  statuses: " + show(await p.evaluate(() => window.statuses.splice(0))));
  console.log("  pane:     " + show(pane().slice(-3)));
  console.log("  screen:   " + show(await p.evaluate(() => { const b = window.h.term.buffer.active; const out = []; for (let i = 0; i < b.length; i++) { const l = b.getLine(i).translateToString(true); if (l.trim()) out.push(l); } return out.slice(-3); })));
  console.log("  tmux clients attached: " + clients());
};
const type = (p, text) => p.evaluate((t) => window.h.term.input(t, true), text);

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await browser.newPage();
  phase = "1-open-and-type";
  await p.goto(url);
  await p.waitForFunction(() => window.ids.length === 1);
  await sleep(1500);
  await type(p, "echo one\r");
  await sleep(500);
  await report(p, phase);

  phase = "2-drop-then-reconnect-same-terminal";
  serverSockets.at(-1).terminate(); // the connection breaks with no closing handshake
  await sleep(300);
  execFileSync("tmux", ["-L", SOCK, "send-keys", "-t", "sh-repro", "echo while-away", "Enter"]); // output the page misses
  await p.waitForFunction(() => window.ids.length === 2, null, { timeout: 10000 });
  await sleep(1000);
  await type(p, "echo two\r");
  await sleep(500);
  await report(p, phase);

  phase = "3-drop-terminal-gone-fresh-attach";
  const old = await p.evaluate(() => window.ids.at(-1));
  serverSockets.at(-1).terminate();
  await sleep(200);
  registry.remove(old); // what the 120 s grace does: the old SSH session (here the old tmux client) is ended
  await p.waitForFunction(() => window.ids.length === 3, null, { timeout: 10000 });
  await sleep(2000);
  await type(p, "echo three\r");
  await sleep(500);
  await report(p, phase);

  phase = "4-silent-death-noticed-when-the-operator-types";
  await sleep(2500); // the terminal has been quiet for a moment
  muted.add(serverSockets.at(-1)); // the link dies; neither side is told
  let t0 = Date.now();
  await type(p, "echo into-the-void\r");
  await p.waitForFunction(() => window.ids.length === 4, null, { timeout: 20000 });
  console.log(`\n[phase 4] reconnected ${((Date.now() - t0) / 1000).toFixed(1)} s after the keystroke`);
  await sleep(1000);
  await type(p, "echo four\r");
  await sleep(500);
  await report(p, phase);

  phase = "5-silent-death-noticed-by-silence-alone";
  muted.add(serverSockets.at(-1));
  t0 = Date.now();
  await p.waitForFunction(() => window.ids.length === 5, null, { timeout: 70000 });
  console.log(`\n[phase 5] reconnected ${((Date.now() - t0) / 1000).toFixed(1)} s after the link went silent, with no event at all`);
  await sleep(1000);
  await type(p, "echo five\r");
  await sleep(500);
  await report(p, phase);
  console.log("\nids: " + show(await p.evaluate(() => window.ids)));
  console.log("dials: " + show(dials));
} finally {
  await browser.close();
  try { execFileSync("tmux", ["-L", SOCK, "kill-server"]); } catch {}
  for (const c of children) c.kill();
  wss.close(); server.close();
  setTimeout(() => process.exit(0), 200);
}
