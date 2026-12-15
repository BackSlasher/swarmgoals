// Engine tick benchmark. Run with:  bun bench/tick.ts
// (Node's --experimental-strip-types can't resolve the extensionless imports
// the rest of the codebase uses; bun can. `npx tsx` isn't installed.)
//
// Measures time per tick for 20 / 100 / 500 drones:
//   noop    - drones do nothing: pure engine overhead (deliver, step dispatch,
//             resolve, spatial hash rebuild).
//   api     - each drone makes the host calls gather makes (one neighbors(),
//             three broadcasts, light, status) and no logic: engine + host-API
//             cost, i.e. what the engine charges a real Lua VM per tick.
//   gather  - the full mock gather program; gather minus api ~ the program's
//             own (TypeScript) cost, standing in for VM cost.
// Plus the cost of one snapshot() (sent to the UI at most once per frame).

import { gatherLevel } from "../src/engine/levels";
import { MOCK_PROGRAMS } from "../src/engine/mockprograms";
import { MockLuaRuntime } from "../src/engine/mockvm";
import type { LevelConfig } from "../src/engine/types";
import { World } from "../src/engine/world";

const runtime = new MockLuaRuntime({
  ...MOCK_PROGRAMS,
  api: {
    step(api) {
      api.neighbors();
      api.broadcast("lead", api.id());
      api.broadcast("hop", 1);
      api.broadcast("want", { x: 1, y: 2 });
      api.light(10, 20, 30);
      api.status("x");
    },
  },
});

function sizeFor(n: number): { width: number; height: number } {
  // ~15% density zone in a map with room around it
  const side = Math.ceil(Math.sqrt(n / 0.15));
  return { width: Math.max(40, side * 2), height: Math.max(30, side * 2) };
}

function bench(n: number, program: string, ticks: number): { perTick: number; snapshot: number } {
  const level: LevelConfig = { ...gatherLevel(n, sizeFor(n)), goal: undefined, maxTicks: 1_000_000 };
  const w = new World({ level, seed: 1, runtime, source: `mock:${program}` });
  w.run(Math.min(200, ticks)); // warm-up
  const t0 = performance.now();
  w.run(ticks);
  const t1 = performance.now();
  if (w.outcome) throw new Error(`run ended early: ${JSON.stringify(w.outcome).slice(0, 200)}`);
  let snaps = 0;
  const s0 = performance.now();
  while (performance.now() - s0 < 200) {
    w.snapshot();
    snaps++;
  }
  return { perTick: (t1 - t0) / ticks, snapshot: (performance.now() - s0) / snaps };
}

const rows: string[] = [];
rows.push("drones  program  ms/tick   us/drone/tick  ticks/s   snapshot ms");
for (const n of [20, 100, 500]) {
  for (const program of ["noop", "api", "gather"]) {
    const ticks = n >= 500 ? 2000 : 5000;
    const r = bench(n, program, ticks);
    rows.push(
      `${String(n).padStart(6)}  ${program.padEnd(7)}  ${r.perTick.toFixed(4).padStart(7)}   ${((r.perTick * 1000) / n).toFixed(2).padStart(13)}  ${Math.round(1000 / r.perTick).toString().padStart(7)}   ${r.snapshot.toFixed(3).padStart(10)}`,
    );
  }
}
console.log(rows.join("\n"));
