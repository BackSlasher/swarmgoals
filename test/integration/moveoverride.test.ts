// "The last move() in a tick wins": the World records when a later move()/stop()
// replaces an earlier one, and the editor flags the trap where a real move is
// silently replaced by move(0, 0). The sources are a play-tester's First light code.

import { describe, expect, it } from "vitest";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { createJsRuntime } from "../../src/worker/jsRuntime";
import { describeOverride, groupOverrides } from "../../src/ui/diagnostics";

const level = {
  name: "t", width: 10, height: 8, droneCount: 1,
  spawn: { mode: "fixed", cells: [{ x: 2, y: 0 }] },
  comm: { range: 2, latency: 1 }, moveMode: "4way",
  vm: { instructionBudget: 10000, budgetMode: "abort", memoryCap: 512 * 1024 },
  onError: "end", maxTicks: 100,
  plan: [{ x: 4, y: 3, r: 255, g: 0, b: 0 }],
} as unknown as LevelConfig;

// Gets stuck: once x == me.x, line 7 becomes move(0, 0) and replaces line 5's move(0, 1).
const STUCK = `function step() {
  const me = plan()[id()];
  const { x, y } = pos();
  if (y < me.y) {
    move(0, 1);
  }
  move(me.x - x, 0);
}
`;
// Works: the second move only runs while the drone is in the wrong column.
const WORKS = `function step() {
  const me = plan()[id()];
  const { x, y } = pos();
  if (y < me.y) {
    move(0, 1);
  }
  if (x !== me.x) {
    move(me.x - x, 0);
  }
}
`;

async function run(src: string, ticks: number) {
  const w = new World({ level, seed: 1, runtime: createJsRuntime(), source: src });
  for (let t = 0; t < ticks; t++) w.step();
  const snap = w.snapshot();
  w.dispose();
  return snap;
}

describe("replaced move() calls", () => {
  it("the stuck version: flagged at the forward move, naming the line that replaced it", async () => {
    const snap = await run(STUCK, 6);
    expect([snap.drones[0]!.x, snap.drones[0]!.y]).toEqual([4, 0]); // spread to the right column, never flew forward
    const o = snap.drones[0]!.lastOverride!;
    expect(o).toMatchObject({ tick: 6, line: 5, dx: 0, dy: 1, byLine: 7, byDx: 0, byDy: 0, byStop: false });
    const groups = groupOverrides(snap.drones);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ line: 5, kind: "override", droneIds: [0] });
    expect(describeOverride(o)).toBe("move(0, 1) was replaced by move(0, 0) on line 7 in the same tick, so the drone stayed put. Only the last move() in a tick counts.");
  });

  it("the working version: a move replaced by another move is recorded but not flagged", async () => {
    const snap = await run(WORKS, 6);
    expect([snap.drones[0]!.x, snap.drones[0]!.y]).toEqual([4, 3]);
    expect(snap.drones[0]!.lastOverride).toMatchObject({ tick: 2, line: 5, byLine: 8, byDx: 1, byDy: 0 });
    expect(groupOverrides(snap.drones)).toEqual([]);
  });

  it("a deliberate stop() after a move is not flagged", async () => {
    const snap = await run(`function step() {\n  move(1, 0);\n  stop();\n}\n`, 2);
    expect(snap.drones[0]!.lastOverride).toMatchObject({ line: 2, byLine: 3, byStop: true });
    expect(groupOverrides(snap.drones)).toEqual([]);
  });
});
