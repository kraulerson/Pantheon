// BUGS #100 check: the REAL terminal route (dist, registerTerminalRoute on Fastify), the real browser client (dist) and
// a real xterm in headless Chrome, against a local tmux instead of an SSH session (each dial = a new tmux client).
// The page keeps its terminal id in sessionStorage and reattaches with ?session=<id> after a reload, as the console
// page does. After more than 64 KiB of output, a reload must leave the page in tmux's alternate screen with bracketed
// paste on, and a two-line paste must reach the PTY inside paste brackets.
// usage: node bugs100-reload.mjs <control-plane dir> <playwright-core dir> <tmux conf>
// Prints PASS / FAIL per check, or VOID when the precondition does not hold; exit 0 only when every check passes.
import { spawn, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [cpDir, pwDir, tmuxConf] = process.argv.slice(2);
const fileUrl = (p) => "file://" + encodeURI(p);
const imp = async (p) => import(fileUrl(p));
const { registerTerminalRoute } = await imp(`${cpDir}/dist/http/routes/terminal.js`);
const { TerminalRegistry } = await imp(`${cpDir}/dist/devmachine/terminal-gateway.js`);
const { RegistryService } = await imp(`${cpDir}/dist/registry/service.js`);
const { SqliteRegistry } = await imp(`${cpDir}/dist/registry/sqlite-repository.js`);
const client = await imp(`${cpDir}/dist/http/terminal-client.js`);
const Fastify = (await imp(`${cpDir}/node_modules/fastify/fastify.js`)).default;
const pw = await imp(`${pwDir}/index.mjs`);
const chromium = pw.chromium ?? pw.default.chromium;

const SOCK = "bugs100";
const SESSION = "repro";
const TMUX = ["-L", SOCK, "-f", tmuxConf];
const show = (s) => JSON.stringify(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let phase = "boot";
const writes = []; // what reached each PTY, by phase
const children = [];

function ptySession() {
  const child = spawn("python3", ["-c", "import pty,sys; pty.spawn(sys.argv[1:])", "tmux", ...TMUX, "new-session", "-A", "-s", SESSION], {
    env: { ...process.env, TERM: "xterm-256color" },
    stdio: ["pipe", "pipe", "inherit"]
  });
  children.push(child);
  return {
    write: (d) => { writes.push({ phase, d }); child.stdin.write(d); },
    onData: (cb) => child.stdout.on("data", cb),
    onClose: (cb) => child.on("close", cb),
    resize: () => {},
    close: () => child.kill()
  };
}

const registry = new RegistryService(new SqliteRegistry(":memory:"));
const m = registry.createDevMachine({ logicalName: "mac-studio", host: "127.0.0.1", user: "karl", enabled: true });
registry.markProvisioned(m.id, "harness");
const terminals = new TerminalRegistry();
const dials = [];
const quiet = { info: (o) => { if (o && o.event === "terminal.attached") console.log(`[route] attached resume=${o.resume} terminal=${o.terminal}`); }, warn: () => {}, error: () => {} };

const xtermJs = readFileSync(`${cpDir}/node_modules/@xterm/xterm/lib/xterm.js`, "utf8");
const fitJs = readFileSync(`${cpDir}/node_modules/@xterm/addon-fit/lib/addon-fit.js`, "utf8");
const page = (port) => `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="t" style="width:900px;height:500px"></div>
<script src="/xterm.js"></script><script src="/fit.js"></script>
<script>
${client.TERMINAL_ADDONS_JS}
${client.TERMINAL_CLIPBOARD_JS}
${client.TERMINAL_OPEN_JS}
window.ids = [];
var resume = sessionStorage.getItem('rk');
var url = 'ws://127.0.0.1:${port}/terminal/mac-studio?tmux=${SESSION}' + (resume ? '&session=' + encodeURIComponent(resume) : '');
window.h = pantheonOpenTerminal(document.getElementById('t'), url,
  { label: 'repro', status: function () {}, onReady: function (id) { window.ids.push(id); sessionStorage.setItem('rk', id); } });
</script></body></html>`;

const app = Fastify();
await registerTerminalRoute(app, {
  registry,
  terminals,
  connect: async (_target, _handle, command) => { dials.push(String(command)); return ptySession(); },
  log: quiet
});
app.get("/xterm.js", (_req, reply) => reply.type("text/javascript").send(xtermJs));
app.get("/fit.js", (_req, reply) => reply.type("text/javascript").send(fitJs));
app.get("/", (_req, reply) => reply.type("text/html").send(page(app.server.address().port)));
await app.listen({ port: 0, host: "127.0.0.1" });
const url = `http://127.0.0.1:${app.server.address().port}/`;

const tmux = (...args) => execFileSync("tmux", ["-L", SOCK, ...args], { encoding: "utf8" });
const modes = (p) => p.evaluate(() => ({ buffer: window.h.term.buffer.active.type, bracketedPaste: window.h.term.modes.bracketedPasteMode }));
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${detail}`); };

const browser = await chromium.launch({ channel: "chrome", headless: true });
let exitCode = 1;
try {
  const p = await browser.newPage();
  phase = "1-open";
  await p.goto(url);
  await p.waitForFunction(() => window.ids.length === 1, null, { timeout: 10000 });
  await sleep(1500);
  tmux("send-keys", "-t", SESSION, "printf '\\033[?2004h'", "Enter"); // the pane asks for bracketed paste, as Claude Code does
  await sleep(1000);
  const before = await modes(p);
  console.log(`[phase 1] page before the reload: ${show(before)}`);
  if (before.buffer !== "alternate" || before.bracketedPaste !== true) {
    console.log("VOID  precondition: the page is not in tmux's alternate screen with bracketed paste on before the reload");
    process.exitCode = 2;
  } else {
    phase = "2-output";
    const id1 = await p.evaluate(() => window.ids[0]);
    let rounds = 0;
    while (terminals.get(id1).startPosition() === 0 && rounds < 20) { // 0 until the 64 KiB scrollback has dropped its start
      tmux("send-keys", "-t", SESSION, "seq 1 20000", "Enter");
      await sleep(1500);
      rounds++;
    }
    const dropped = terminals.get(id1).startPosition();
    console.log(`[phase 2] output rounds ${rounds}; characters already dropped from the scrollback: ${dropped}`);
    if (dropped === 0) {
      console.log("VOID  precondition: the scrollback never passed 64 KiB");
      process.exitCode = 2;
    } else {
      phase = "3-reload";
      await p.reload();
      await p.waitForFunction(() => window.ids.length === 1, null, { timeout: 10000 });
      await sleep(2500);
      const after = await modes(p);
      const id2 = await p.evaluate(() => window.ids[0]);
      console.log(`[phase 3] page after the reload: ${show(after)}; id ${id2 === id1 ? "unchanged" : "changed"}; dials ${dials.length}`);
      check("alternate screen after the reload", after.buffer === "alternate", `(buffer: ${after.buffer})`);
      check("bracketed paste on after the reload", after.bracketedPaste === true, `(bracketedPasteMode: ${after.bracketedPaste})`);
      phase = "4-paste";
      await p.evaluate(() => window.h.term.paste("echo pasted-1\necho pasted-2"));
      await sleep(800);
      const sent = writes.filter((w) => w.phase === "4-paste").map((w) => w.d).join("");
      check("two-line paste reaches the PTY inside paste brackets", sent.includes("\x1b[200~echo pasted-1\recho pasted-2\x1b[201~"), `(sent: ${show(sent)})`);
      const clients = tmux("list-clients").trim().split("\n").filter(Boolean).length;
      check("one tmux client attached at the end (the old one detached)", clients === 1, `(clients: ${clients})`);
      exitCode = results.every(Boolean) ? 0 : 1;
      process.exitCode = exitCode;
    }
  }
} finally {
  await browser.close();
  try { tmux("kill-server"); } catch {}
  for (const c of children) c.kill();
  await app.close();
  setTimeout(() => process.exit(process.exitCode ?? exitCode), 200);
}
