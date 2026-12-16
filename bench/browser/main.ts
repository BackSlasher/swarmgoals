// Browser runner for bench/workloads.ts: runs the benchmark in a Web Worker
// (like the game's simulation) and exposes the result as window.__bench.

const out = document.getElementById("out")!;
const params = new URLSearchParams(location.search);
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
const w = window as unknown as { __bench?: unknown; __benchLog: string[] };
w.__benchLog = [];
worker.onmessage = (e: MessageEvent<{ log?: string; done?: unknown; error?: string }>) => {
  if (e.data.log) {
    w.__benchLog.push(e.data.log);
    out.textContent = w.__benchLog.join("\n");
  }
  if (e.data.error) w.__bench = { error: e.data.error };
  if (e.data.done) {
    w.__bench = e.data.done;
    out.textContent = (e.data.done as { table: string }).table;
  }
};
worker.postMessage({ repeats: Number(params.get("repeats") ?? 5), only: params.get("only")?.split(",") });
