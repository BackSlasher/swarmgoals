// Runs the built browser benchmark in a Chromium reachable over CDP, in a new
// window of its own (closed afterwards; other tabs are never touched).
//   node bench/browser/cdp-run.mjs <page url> [out.json]   (CDP at $CDP, default http://localhost:9222)
import { writeFileSync } from "node:fs";

const [url, outFile] = process.argv.slice(2);
const cdp = process.env.CDP ?? "http://localhost:9222";
const version = await (await fetch(`${cdp}/json/version`)).json();

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
  };
  const ready = new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, (m) => (m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  return { ready, send, close: () => ws.close() };
}

const browser = connect(version.webSocketDebuggerUrl);
await browser.ready;
const { targetId } = await browser.send("Target.createTarget", { url, newWindow: true });
try {
  const page = connect(`${cdp.replace(/^http/, "ws")}/devtools/page/${targetId}`);
  await page.ready;
  const started = Date.now();
  let lastLog = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const { result } = await page.send("Runtime.evaluate", { expression: "JSON.stringify({ done: window.__bench ?? null, log: window.__benchLog ?? [] })", returnByValue: true });
    const v = JSON.parse(result.value ?? "{}");
    for (const l of (v.log ?? []).slice(lastLog)) console.error(l);
    lastLog = (v.log ?? []).length;
    if (v.done) {
      if (v.done.error) throw new Error(v.done.error);
      console.log(v.done.table);
      if (outFile) writeFileSync(outFile, JSON.stringify(v.done, null, 1));
      break;
    }
    if (Date.now() - started > 30 * 60_000) throw new Error("timed out");
  }
  page.close();
} finally {
  await browser.send("Target.closeTarget", { targetId });
  browser.close();
}
