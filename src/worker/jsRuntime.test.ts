// Ids are 0-based from the engine to the player's code: id(), neighbour ids
// and plan rows agree. Guards the 1-based shim in jsRuntime.ts (see its TODO):
// if src/jsvm drops its own `- 1` without the shim going too, or the other
// way round, this fails.

import { describe, expect, it } from "vitest";
import { World } from "../engine/world";
import { createJsRuntime } from "./jsRuntime";

describe("drone ids on the JS runtime", () => {
  it("id() and neighbors() ids count from 0, like the engine's and plan()'s", () => {
    const w = new World({
      level: {
        width: 6,
        height: 2,
        droneCount: 3,
        spawn: { mode: "fixed", cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }] },
        comm: { range: 2, latency: 1 },
        moveMode: "4way",
        vm: { instructionBudget: 10_000, budgetMode: "abort", memoryCap: 1 << 20 },
        maxTicks: 10,
        plan: ["zero", "one", "two"],
      },
      seed: 1,
      runtime: createJsRuntime(),
      source: "function step() {\n  log(`${id()} ${plan()[id()]} [${neighbors().map((n) => n.id).join(\",\")}]`);\n}",
    });
    expect(w.loadErrors()).toEqual([]);
    w.step();
    expect([0, 1, 2].map((i) => w.inspect(i)!.log[0]!.text)).toEqual(["0 zero [1,2]", "1 one [0,2]", "2 two [0,1]"]);
    expect(w.snapshot().drones.map((d) => d.id)).toEqual([0, 1, 2]);
    w.dispose();
  });
});
