// Usage: node tests/browser.mjs <url> [timeoutSec]
// Opens the page in headless Chromium and prints #out once its text starts with RESULT (or PASS/FAIL).
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";

const [url, timeout = "180"] = process.argv.slice(2);
const dir = mkdtempSync(tmpdir() + "/chr-");
const port = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn("chromium", ["--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${port}`,
  `--user-data-dir=${dir}`, "--window-size=1400,1000", "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let code = 2;
try {
  let targets;
  for (let i = 0; i < 50 && !targets; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { await sleep(200); }
  }
  const ws = new WebSocket(targets.find(t => t.type === "page").webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  let id = 0; const pending = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) pending.get(d.id)(d); };
  const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send("Page.navigate", { url });
  const end = Date.now() + Number(timeout) * 1000;
  while (Date.now() < end) {
    await sleep(1000);
    const r = await send("Runtime.evaluate", { expression: "document.getElementById('out')?.textContent || ''" });
    const text = r.result?.result?.value || "";
    if (/^(RESULT|PASS|FAIL)/.test(text)) { console.log(text); code = text.startsWith("FAIL") || text.includes('"ok":false') ? 1 : 0; break; }
  }
  if (code === 2) console.log("TIMEOUT");
} finally {
  if (chrome.exitCode === null && chrome.signalCode === null) { const gone = new Promise(r => chrome.once("exit", r)); chrome.kill(); await gone; }
  await rm(dir, { recursive: true, force: true, maxRetries: 10 });  // /tmp is often a small tmpfs: a profile per test fills it
}
process.exit(code);
