// Rewind cost: rewinding re-simulates from tick 0 (World cannot be cloned: the
// Lua states live in wasm memory). Run with:  bun bench/rewind.ts
//
// For 20 / 100 / 500 drones running scripts/gather.lua with real Lua, reports
// the time to build a fresh World (load + init for every drone) and to
// re-simulate to tick T (what a rewind costs without checkpoints, e.g. the mock
// runtime), then the cost of checkpoints, which SimHost uses with real Lua.

import { readFileSync } from "node:fs";
import { gatherLevel } from "../src/engine/levels";
import { World } from "../src/engine/world";
import { loadLuaRuntime } from "../src/vm/index";

const source = readFileSync(new URL("../scripts/gather.lua", import.meta.url), "utf8");

function sizeFor(n: number): { width: number; height: number } {
  const side = Math.ceil(Math.sqrt(n / 0.15));
  return { width: Math.max(40, side * 2), height: Math.max(30, side * 2) };
}

const targets = [100, 300, 1000];
console.log("drones | build ms | " + targets.map((t) => `to ${t} ms`).join(" | ") + " | ms/tick");
for (const n of [20, 100, 500]) {
  const level = { ...gatherLevel(n, sizeFor(n)), goal: undefined, maxTicks: 100_000 };
  const runtime = await loadLuaRuntime(); // fresh module per size, as the worker does per load
  // warm-up
  new World({ level, seed: 1, runtime, source }).dispose();
  const cells: string[] = [];
  let build = 0;
  let perTick = 0;
  for (const T of targets) {
    if (n === 500 && T > 300) {
      cells.push(`~${Math.round(perTick * T + build)} (est.)`);
      continue;
    }
    const t0 = performance.now();
    const w = new World({ level, seed: 1, runtime, source });
    const t1 = performance.now();
    for (let k = 0; k < T; k++) w.step();
    const t2 = performance.now();
    w.dispose();
    build = t1 - t0;
    perTick = (t2 - t1) / T;
    cells.push((t2 - t0).toFixed(0));
  }
  console.log(`${n} | ${build.toFixed(1)} | ${cells.join(" | ")} | ${perTick.toFixed(2)}`);
}

// Checkpoints (what SimHost.rewind actually does with the Lua runtime): every
// CHECKPOINT_INTERVAL ticks a copy of wasm memory + World JS state is kept, so
// a rewind = restore the nearest checkpoint + re-simulate < interval ticks.
console.log("\ndrones | checkpoint MB | take ms | restore ms | worst rewind ms (restore + 24 ticks)");
for (const n of [20, 100, 500]) {
  const level = { ...gatherLevel(n, sizeFor(n)), goal: undefined, maxTicks: 100_000 };
  const w = new World({ level, seed: 1, runtime: await loadLuaRuntime(), source });
  w.run(50);
  const reps = 5;
  let t0 = performance.now();
  let cp = w.checkpoint()!;
  for (let k = 1; k < reps; k++) cp = w.checkpoint()!;
  const take = (performance.now() - t0) / reps;
  w.run(30);
  t0 = performance.now();
  for (let k = 0; k < reps; k++) w.restore(cp);
  const restore = (performance.now() - t0) / reps;
  t0 = performance.now();
  w.restore(cp);
  for (let k = 0; k < 24; k++) w.step();
  const worst = performance.now() - t0;
  console.log(`${n} | ${(cp.byteLength / 2 ** 20).toFixed(1)} | ${take.toFixed(1)} | ${restore.toFixed(1)} | ${worst.toFixed(0)}`);
  w.dispose();
}
