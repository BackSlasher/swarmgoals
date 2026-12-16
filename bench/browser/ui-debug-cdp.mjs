// Spike demo: the full game UI running 1-1 in JS (?lang=js) with the debugger,
// driven over CDP in a new window of its own (closed afterwards). Seeds the
// JS solution and a breakpoint on line 11 (move(1, 0)), presses Run, waits for
// the pause, reads the debug strip and the Drone tab, steps over, reads again,
// continues to the goal, and saves screenshots.
//   node bench/browser/ui-debug-cdp.mjs <app base url> <solution.js> <out dir>
import { readFileSync, writeFileSync } from "node:fs";

const [base, solutionFile, outDir] = process.argv.slice(2);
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
  const ready = new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, (m) => (m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  return { ready, send, close: () => ws.close() };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = connect(version.webSocketDebuggerUrl);
await browser.ready;
const url = `${base}/?lang=js#/first-light`;
const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", newWindow: true });
const report = {};
try {
  const page = connect(`${cdp.replace(/^http/, "ws")}/devtools/page/${targetId}`);
  await page.ready;
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  const ev = async (expression) => (await page.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;
  const shot = async (name) => {
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${outDir}/${name}.png`, Buffer.from(data, "base64"));
  };
  const waitFor = async (expr, ms = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await ev(expr);
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${expr}`);
      await sleep(200);
    }
  };
  await page.send("Page.navigate", { url });
  await waitFor("document.readyState === 'complete'");
  const solution = readFileSync(solutionFile, "utf8");
  await ev(`localStorage.setItem("swarmgoals:code:first-light:js", ${JSON.stringify(JSON.stringify(solution))}); localStorage.setItem("swarmgoals:breakpoints:first-light:js", "[11]"); true`);
  await page.send("Page.reload", {});
  await sleep(500);
  await waitFor("document.readyState === 'complete' && document.querySelector('.cm-content')?.textContent.includes('function step')");
  await sleep(1500);
  report.editorFirstLine = await ev("document.querySelector('.cm-content .cm-line')?.textContent");
  await ev("document.getElementById('run').click(), true");
  report.pausedAt = await waitFor("(document.getElementById('debugLocation')?.textContent || '').match(/line/) ? document.getElementById('debugLocation').textContent : ''");
  await sleep(600);
  report.inspectorAtBreakpoint = await ev("document.getElementById('inspector').innerText.slice(0, 900)");
  await shot("1-breakpoint");
  await ev("document.getElementById('dbgOver').click(), true");
  await sleep(800);
  report.afterStepOver = await ev("document.getElementById('debugLocation').textContent");
  report.inspectorAfterStep = await ev("document.getElementById('inspector').innerText.slice(0, 900)");
  await shot("2-step-over");
  await ev("document.getElementById('dbgOver').click(), true");
  await sleep(800);
  report.afterSecondStep = await ev("document.getElementById('debugLocation').textContent");
  // clear the breakpoint (click the gutter marker's line) is not needed: continue until the goal.
  await ev(`localStorage.setItem("swarmgoals:breakpoints:first-light:js", "[]"); true`);
  for (let i = 0; i < 80; i++) {
    const loc = await ev("document.getElementById('debugLocation').textContent");
    const ended = await ev("document.body.innerText.includes('Solved') || document.body.innerText.includes('Showtime')");
    if (ended) break;
    if (/line/.test(loc)) await ev("document.getElementById('dbgContinue').click(), true");
    await sleep(250);
  }
  await sleep(2500);
  report.end = await ev("Array.from(document.querySelectorAll('.toast')).map((t) => t.innerText).join(' | ').slice(0, 300)");
  report.results = await ev("(document.getElementById('panel-results')?.innerText || '').slice(0, 300)");
  await shot("3-end");
  page.close();
} finally {
  await browser.send("Target.closeTarget", { targetId });
  browser.close();
}
console.log(JSON.stringify(report, null, 1));
