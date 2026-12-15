// Milestone 1 acceptance checks: the real Lua VM driving the real engine.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadLuaRuntime } from "../../src/vm/index";
import { World } from "../../src/engine/world";
import { fireflyLevel, gatherLevel, sandboxLevel } from "../../src/engine/levels";
import type { LevelConfig } from "../../src/engine/types";

const script = (name: string) => readFileSync(new URL(`../../scripts/${name}.lua`, import.meta.url), "utf8");

async function makeWorld(level: LevelConfig, source: string, seed: number) {
  const runtime = await loadLuaRuntime();
  return new World({ level, seed, runtime, source, chunkName: "script" });
}

describe("M1 with real Lua", () => {
  it("gather.lua reaches the cluster goal without crashing", async () => {
    for (const seed of [1, 2, 3]) {
      const w = await makeWorld(gatherLevel(20), script("gather"), seed);
      expect(w.loadErrors()).toEqual([]);
      const outcome = w.run(2000);
      expect(outcome?.kind, `seed ${seed}`).toBe("goal");
      w.dispose();
    }
  });

  it("firefly.lua synchronises", async () => {
    for (const seed of [1, 2, 3]) {
      const w = await makeWorld(fireflyLevel(20), script("firefly"), seed);
      const outcome = w.run(3000);
      expect(outcome?.kind, `seed ${seed}`).toBe("goal");
      w.dispose();
    }
  });

  it("an infinite loop is cut off by the budget and the simulation keeps running", async () => {
    const w = await makeWorld({ ...sandboxLevel(5), maxTicks: 50 }, script("infinite_loop"), 1);
    const outcome = w.run(50);
    expect(outcome?.kind).toBe("timeout");
    expect(w.snapshot().tick).toBe(50);
    expect(w.snapshot().stats.budgetEvents).toBe(5 * 50);
    w.dispose();
  });

  it("a memory hog hits the cap cleanly and ends the run, naming the drone and line", async () => {
    const w = await makeWorld({ ...sandboxLevel(5), maxTicks: 50 }, script("memory_hog"), 1);
    const outcome = w.run(50);
    expect(outcome?.kind).toBe("crash");
    if (outcome?.kind !== "crash") return;
    expect(outcome.crashes.length).toBeGreaterThan(0);
    expect(outcome.crashes.every((c) => c.reason === "memory" && c.drones.length === 1 && typeof c.line === "number")).toBe(true);
    const s = w.snapshot();
    expect(s.stats.memoryDeaths).toBe(outcome.crashes.length);
    expect(s.tick).toBe(outcome.tick);
    w.dispose();
  });

  it("legacy onError skip: memory hogs die and the simulation keeps running", async () => {
    const w = await makeWorld({ ...sandboxLevel(5), maxTicks: 50, onError: "skip" }, script("memory_hog"), 1);
    const outcome = w.run(50);
    expect(outcome?.kind).toBe("timeout");
    const s = w.snapshot();
    expect(s.stats.memoryDeaths).toBe(5);
    expect(s.drones.every((d) => !d.alive)).toBe(true);
    w.dispose();
  });

  it("same seed twice gives identical state after 1,000 ticks; different seed differs", async () => {
    const hashAt1000 = async (seed: number) => {
      const level = { ...gatherLevel(30), maxTicks: 5000, goal: undefined };
      const w = await makeWorld(level, script("gather"), seed);
      w.run(1000);
      const h = w.hashState();
      w.dispose();
      return h;
    };
    const a = await hashAt1000(42);
    const b = await hashAt1000(42);
    const c = await hashAt1000(43);
    console.log(`state hash after 1000 ticks: seed 42 = ${a.toString(16)} (twice), seed 43 = ${c.toString(16)}`);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  }, 30_000); // 3000 ticks of real Lua: ~5 s on a loaded machine

  it("perf: time per tick with real Lua (gather.lua)", async () => {
    for (const n of [20, 100, 500]) {
      const size = { width: Math.ceil(Math.sqrt(n / 0.05)), height: Math.ceil(Math.sqrt(n / 0.05)) };
      const level = { ...gatherLevel(n, size), maxTicks: 100_000, goal: undefined };
      const w = await makeWorld(level, script("gather"), 7);
      w.run(20); // warm-up
      const ticks = 200;
      const t0 = performance.now();
      const outcome = w.run(ticks);
      const ms = (performance.now() - t0) / ticks;
      console.log(`${n} drones: ${ms.toFixed(3)} ms/tick${outcome ? ` (ended: ${outcome.kind})` : ""}`);
      w.dispose();
    }
  }, 120_000);
});
