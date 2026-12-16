// Ids are 0-based from the engine to the player's code: id(), neighbour ids
// and plan rows agree (the VM passes host ids through unchanged).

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

describe("NaN and the infinities on the JS runtime", () => {
  const level = {
    width: 4,
    height: 2,
    droneCount: 1,
    spawn: { mode: "fixed" as const, cells: [{ x: 0, y: 0 }] },
    comm: { range: 2, latency: 1 },
    moveMode: "4way" as const,
    vm: { instructionBudget: 10_000, budgetMode: "abort" as const, memoryCap: 1 << 20 },
    maxTicks: 10,
  };

  it("show as themselves in the top-level variables and log(), and survive structured clone (postMessage)", async () => {
    const { formatValue } = await import("../ui/inspectorView");
    const w = new World({ level, seed: 1, runtime: createJsRuntime(), source: "const odd = [0 / 0, 1 / 0, -1 / 0];\nconst o = { r: 0 / 0 };\nfunction step() { log(odd, o.r); }" });
    w.step();
    const d = structuredClone(w.inspect(0)!);
    expect(formatValue(d.globals.odd)).toBe("[NaN, Infinity, -Infinity]");
    expect(formatValue(d.globals.o)).toBe("{r: NaN}");
    expect(d.log[0]!.text).toBe("[NaN, Infinity, -Infinity] NaN");
    w.dispose();
  });

  it("a broadcast of NaN is an error at the call, not a null on the other side", () => {
    const w = new World({ level, seed: 1, runtime: createJsRuntime(), source: "function step() {\n  const xs = [];\n  broadcast(\"rank\", { best: Math.max(...xs) });\n}" });
    w.step();
    expect(w.inspect(0)!.lastError?.message).toMatch(/can't broadcast -Infinity: the value for `rank` has -Infinity at `\.best`/);
    expect(w.inspect(0)!.lastError?.line).toBe(3);
    w.dispose();
  });
});
