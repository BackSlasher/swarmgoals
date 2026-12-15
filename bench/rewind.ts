// Rewind cost: rewinding re-simulates from tick 0 (World cannot be cloned: the
// Lua states live in wasm memory). Run with:  bun bench/rewind.ts
//
// For 20 / 100 / 500 drones running scripts/gather.lua with real Lua, reports
// the time to build a fresh World (load + init for every drone) and to
// re-simulate to tick T, which is what SimHost.rewind does for a backwards jump.

import { readFileSync } from "node:fs";
import { gatherLevel } from "../src/engine/levels";
import { World } from "../src/engine/world";
import { loadLuaRuntime } from "../src/vm/index";

const source = readFileSync(new URL("../scripts/gather.lua", import.meta.url), "utf8");
const runtime = await loadLuaRuntime();

function sizeFor(n: number): { width: number; height: number } {
  const side = Math.ceil(Math.sqrt(n / 0.15));
  return { width: Math.max(40, side * 2), height: Math.max(30, side * 2) };
}

const targets = [100, 300, 1000];
console.log("drones | build ms | " + targets.map((t) => `to ${t} ms`).join(" | ") + " | ms/tick");
for (const n of [20, 100, 500]) {
  const level = { ...gatherLevel(n, sizeFor(n)), goal: undefined, maxTicks: 100_000 };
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
