// Inspector's "last tick ended at line N": the VM reports the player's line at
// every host-API call, and the World keeps where each drone's step() ended.

import { describe, expect, it } from "vitest";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { createJsRuntime } from "../../src/worker/jsRuntime";

const SRC = `function helper() {
  [0].forEach(() => stop());
}
function step() {
  const { x, y } = pos();
  if (id() === 0) {
    move(1, 0);
  } else if (id() === 1) {
    const boom = undefined; return boom.x;
  } else if (id() === 2) {
    helper();
  }
}
`;

function level(): LevelConfig {
  return {
    name: "t",
    width: 20,
    height: 5,
    droneCount: 4,
    spawn: { mode: "fixed", cells: [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 9, y: 1 }, { x: 13, y: 1 }] },
    comm: { range: 2, latency: 1 },
    moveMode: "4way",
    vm: { instructionBudget: 10000, budgetMode: "abort", memoryCap: 512 * 1024 },
    onError: "skip",
    maxTicks: 100,
  } as LevelConfig;
}

describe("last host-call line", () => {
  it("records where each drone's step() ended its work", async () => {
    const w = new World({ level: level(), seed: 1, runtime: createJsRuntime(), source: SRC });
    expect(w.inspect(0)!.lastEnd).toBeNull();
    w.step();
    expect(w.inspect(0)!.lastEnd).toEqual({ tick: 1, kind: "call", line: 7, fn: "move" });
    expect(w.inspect(1)!.lastEnd).toEqual({ tick: 1, kind: "error", line: 9 });
    // through forEach (a prelude frame): the player's line inside helper()
    expect(w.inspect(2)!.lastEnd).toEqual({ tick: 1, kind: "call", line: 2, fn: "stop" });
    // drone 3: its last call was id() in the else-if on line 10
    expect(w.inspect(3)!.lastEnd).toEqual({ tick: 1, kind: "call", line: 10, fn: "id" });
    w.dispose();
  });

  it("survives a debugger pause mid-step and does not change the run", async () => {
    const a = new World({ level: level(), seed: 1, runtime: createJsRuntime(), source: SRC });
    const b = new World({ level: level(), seed: 1, runtime: createJsRuntime(), source: SRC });
    b.setBreakpoints([7]);
    let r = b.advance();
    expect(r.kind).toBe("paused");
    while (r.kind === "paused") r = b.resume("none");
    a.step();
    expect(b.inspect(0)!.lastEnd).toEqual(a.inspect(0)!.lastEnd);
    expect(b.hashState()).toBe(a.hashState());
    a.dispose();
    b.dispose();
  });
});
