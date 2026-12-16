// What handing neighbours' data to scripts costs: the engine's frozen inbox
// shared by reference ("share", the default) vs a fresh mutable copy per
// neighbors() call ("copy"), and what a rewind checkpoint (JsRuntime.snapshot)
// costs per drone. gather-500: 500 drones, 20 warm-up ticks, then 200 timed.
// Interleaved repeats; medians. Load average is printed: other jobs skew it.
//   REPEATS=7 npx vitest run -c bench/vitest.config.ts bench/jsvm-handoff.run.ts --silent=false

import { readFileSync } from "node:fs";
import { test } from "vitest";
import { World } from "../src/engine/world";
import { gatherLevel } from "../src/engine/levels";
import { JsRuntime, type HostDataMode } from "../src/jsvm/vm";

const gather = readFileSync(new URL("../scripts/gather.js", import.meta.url), "utf8");
const la = () => readFileSync("/proc/loadavg", "utf8").split(" ").slice(0, 3).join(" ");
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

function world(mode: HostDataMode, runtime = new JsRuntime({ hostData: mode })): World {
  const level = { ...gatherLevel(500, { width: 120, height: 90 }), goal: undefined, maxTicks: 1_000_000 };
  const w = new World({ level, seed: 1, runtime, source: gather });
  if (w.loadErrors().length) throw new Error(JSON.stringify(w.loadErrors()[0]));
  return w;
}

test("neighbour data handoff and snapshots", () => {
  const repeats = Number(process.env.REPEATS ?? 7);
  const times: Record<HostDataMode, number[]> = { share: [], copy: [] };
  const hashes: Record<HostDataMode, string[]> = { share: [], copy: [] };
  console.log(`load before: ${la()}`);
  for (let r = 0; r < repeats; r++) {
    for (const mode of (r % 2 ? ["copy", "share"] : ["share", "copy"]) as HostDataMode[]) {
      const w = world(mode);
      w.run(20);
      const t0 = performance.now();
      w.run(200);
      times[mode].push((performance.now() - t0) / 200);
      hashes[mode].push(String(w.hashState()));
      w.dispose();
    }
  }
  if (hashes.share.some((h, i) => h !== hashes.copy[i])) throw new Error("the two modes diverged");
  console.log(`gather-500 ms/tick, median of ${repeats}: share ${median(times.share).toFixed(2)}, copy ${median(times.copy).toFixed(2)}`);
  console.log(`  share ${times.share.map((x) => x.toFixed(2)).join(" ")}\n  copy  ${times.copy.map((x) => x.toFixed(2)).join(" ")}`);

  // snapshots: size and time per drone, mid-run
  const rt = new JsRuntime();
  const w = world("share", rt);
  w.run(60);
  const snapT: number[] = [];
  const restT: number[] = [];
  let bytes = 0;
  for (let r = 0; r < repeats; r++) {
    const t0 = performance.now();
    const s = rt.snapshot!();
    const t1 = performance.now();
    rt.restore!(s);
    const t2 = performance.now();
    snapT.push(t1 - t0);
    restT.push(t2 - t1);
    bytes = s.byteLength;
    w.run(1);
  }
  const n = rt.vms.length;
  const json = JSON.stringify((rt.snapshot!() as unknown as { drones: unknown[] }).drones).length;
  console.log(`snapshot of ${n} drones at tick ~60: ${(bytes / n).toFixed(0)} B/drone (accounted), ${(json / n).toFixed(0)} B/drone as JSON; snapshot ${((median(snapT) / n) * 1000).toFixed(1)} µs/drone, restore ${((median(restT) / n) * 1000).toFixed(1)} µs/drone`);
  w.dispose();
  console.log(`load after: ${la()}`);
});
