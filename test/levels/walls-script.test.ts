// The Walls sandbox scene (src/sandbox/premades.ts) with scripts/walls.js:
// two groups split by a wall find each other through the gap and settle into
// one compact cluster, with no crashes (walls, edges, collisions) or errors.

import { describe, expect, it } from "vitest";
import { World } from "../../src/engine/world";
import type { WorldSnapshot } from "../../src/engine/types";
import { EXAMPLE_SCRIPTS, premadeById } from "../../src/sandbox/premades";
import { createJsRuntime } from "../../src/worker/jsRuntime";

const SEEDS = Array.from({ length: Number(process.env.WALLS_SEEDS ?? 40) }, (_, i) => i + 1);
/** Largest bounding box side counted as compact for 20 drones. */
const COMPACT = 7;

/** Number of comm-connected components (Chebyshev range). */
function components(s: WorldSnapshot): number {
  const ds = s.drones.filter((d) => d.alive);
  const seen = new Array<boolean>(ds.length).fill(false);
  let count = 0;
  for (let i = 0; i < ds.length; i++) {
    if (seen[i]) continue;
    count++;
    const stack = [i];
    seen[i] = true;
    while (stack.length > 0) {
      const a = ds[stack.pop()!]!;
      for (let j = 0; j < ds.length; j++) {
        const b = ds[j]!;
        if (!seen[j] && Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= s.commRange) {
          seen[j] = true;
          stack.push(j);
        }
      }
    }
  }
  return count;
}

function boxSide(s: WorldSnapshot): number {
  const xs = s.drones.map((d) => d.x);
  const ys = s.drones.map((d) => d.y);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 1;
}

describe("Walls scene with walls.js", () => {
  it("every spawn ends in one compact, connected cluster without crashes or errors", () => {
    const premade = premadeById("walls")!;
    const level = premade.make();
    const settled: number[] = [];
    for (const seed of SEEDS) {
      const w = new World({ level, seed, runtime: createJsRuntime(), source: EXAMPLE_SCRIPTS[premade.script]! });
      expect(w.loadErrors(), `seed ${seed}`).toEqual([]);
      const start = w.snapshot();
      expect(components(start), `seed ${seed}: the halves start apart`).toBeGreaterThan(1);
      // Settled: from this tick on, one component, compact, and nobody moves.
      let since = -1;
      for (let tick = 1; tick <= level.maxTicks; tick++) {
        const outcome = w.run(1);
        const s = w.snapshot();
        expect(s.crash, `seed ${seed} tick ${s.tick}: ${JSON.stringify(s.crash)}`).toBeNull();
        expect(s.drones.every((d) => d.alive && d.lastError === null), `seed ${seed} tick ${s.tick}: drone error`).toBe(true);
        const still = s.drones.every((d) => d.mdx === 0 && d.mdy === 0);
        if (components(s) === 1 && boxSide(s) <= COMPACT && still) {
          if (since < 0) since = s.tick;
        } else since = -1;
        if (outcome) {
          expect(outcome.kind, `seed ${seed}`).toBe("timeout");
          break;
        }
      }
      const end = w.snapshot();
      expect(components(end), `seed ${seed}: one cluster at the end`).toBe(1);
      expect(boxSide(end), `seed ${seed}: compact`).toBeLessThanOrEqual(COMPACT);
      expect(since, `seed ${seed}: settled`).toBeGreaterThan(0);
      settled.push(since);
      w.dispose();
    }
    const sorted = [...settled].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    console.log(`walls.js over ${SEEDS.length} seeds: settled by tick ${sorted.at(-1)} (max), ${median} (median)`);
  }, 120_000);
});
