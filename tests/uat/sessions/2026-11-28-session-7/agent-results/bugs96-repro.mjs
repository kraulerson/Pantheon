// BUGS #96 reproduction: the real ManagedTerminal + attachSocket (dist), the real browser client (dist) and a real
// xterm in headless Chrome, against a local tmux instead of an SSH session. Nothing is typed. Logs every client
// frame the broker receives, per phase, and what the tmux pane shows afterwards.
// usage: node bugs96-repro.mjs <control-plane dir> <playwright-core dir> <tmux conf>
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
const WebSocketServer = wsMod.WebSocketServer;

const SOCK = "bugs96";
const TMUX = ["-L", SOCK, "-f", tmuxConf];
const show = (s) => JSON.stringify(s);
let phase = "boot";
const frames = [];
const children = [];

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
const page = (port) => `<!doctype html><html><body><div id="t" style="width:900px;height:500px"></div>
<script src="/xterm.js"></script><script src="/fit.js"></script>
<script>
${client.TERMINAL_ADDONS_JS}
${client.TERMINAL_CLIPBOARD_JS}
${client.TERMINAL_OPEN_JS}
window.h = pantheonOpenTerminal(document.getElementById('t'), 'ws://127.0.0.1:${port}/ws' + location.search,
  { label: 'repro', status: function (s, t) { window.lastStatus = t; }, onReady: function (id) { window.readyId = id; } });
</script></body></html>`;

const registry = new gw.TerminalRegistry();
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/xterm.js") { res.setHeader("content-type", "text/javascript"); res.end(xtermJs); }
  else if (u.pathname === "/fit.js") { res.setHeader("content-type", "text/javascript"); res.end(fitJs); }
  else { res.setHeader("content-type", "text/html"); res.end(page(server.address().port)); }
});
const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (ws, req) => {
  const id = new URL(req.url, "http://x").searchParams.get("session");
  let term = id ? registry.get(id) : undefined;
  const reattach = term !== undefined;
  if (!term) term = registry.register("t-" + Date.now(), ptySession());
  ws.send(JSON.stringify({ t: "ready", id: term.id }));
  gw.attachSocket({
    send: (d) => ws.send(d),
    onMessage: (cb) => ws.on("message", (raw) => { const s = raw.toString(); frames.push({ phase, s }); cb(s); }),
    onClose: (cb) => ws.on("close", cb),
    close: () => ws.close()
  }, term);
  console.log(`[broker] ${reattach ? "REATTACH to" : "NEW terminal"} ${term.id}`);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pane = () => execFileSync("tmux", ["-L", SOCK, "capture-pane", "-p", "-t", "sh-repro"], { encoding: "utf8" }).split("\n").filter((l) => l.trim() !== "");
const report = (name) => {
  const mine = frames.filter((f) => f.phase === name);
  console.log(`\n=== ${name}: ${mine.length} client frame(s), nothing typed ===`);
  for (const f of mine) console.log("  " + show(f.s));
  console.log("  pane: " + show(pane()));
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const p = await browser.newPage();
  phase = "1-first-open";
  await p.goto(url);
  await p.waitForFunction(() => window.readyId);
  await sleep(2500);
  report(phase);
  const id = await p.evaluate(() => window.readyId);

  phase = "2-reload-reattach";
  await p.goto(url + "?session=" + encodeURIComponent(id));
  await p.waitForFunction(() => window.readyId);
  await sleep(2500);
  report(phase);

  phase = "3-second-reload";
  await p.goto(url + "?session=" + encodeURIComponent(id));
  await p.waitForFunction(() => window.readyId);
  await sleep(2500);
  report(phase);
} finally {
  await browser.close();
  try { execFileSync("tmux", ["-L", SOCK, "kill-server"]); } catch {}
  for (const c of children) c.kill();
  wss.close(); server.close();
  setTimeout(() => process.exit(0), 200);
}
