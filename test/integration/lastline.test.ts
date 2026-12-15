// Inspector's "last tick ended at line N": the VM reports the player's line at
// every host-API call, and the World keeps where each drone's step() ended.

import { describe, expect, it } from "vitest";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { loadLuaRuntime } from "../../src/vm/index";

const SRC = `function helper()
  pcall(stop)
end
function step()
  local x, y = pos()
  if id() == 1 then
    move(1, 0)
  elseif id() == 2 then
    error("boom")
  elseif id() == 3 then
    helper()
  end
end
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
    const w = new World({ level: level(), seed: 1, runtime: await loadLuaRuntime(), source: SRC });
    expect(w.inspect(1)!.lastEnd).toBeNull();
    w.step();
    expect(w.inspect(1)!.lastEnd).toEqual({ tick: 1, kind: "call", line: 7, fn: "move" });
    expect(w.inspect(2)!.lastEnd).toEqual({ tick: 1, kind: "error", line: 9 });
    // through pcall (a C frame): the player's line inside helper()
    expect(w.inspect(3)!.lastEnd).toEqual({ tick: 1, kind: "call", line: 2, fn: "stop" });
    // drone 4: its last call was id() in the elseif on line 10
    expect(w.inspect(4)!.lastEnd).toEqual({ tick: 1, kind: "call", line: 10, fn: "id" });
    w.dispose();
  });

  it("survives a debugger pause mid-step and does not change the run", async () => {
    const a = new World({ level: level(), seed: 1, runtime: await loadLuaRuntime(), source: SRC });
    const b = new World({ level: level(), seed: 1, runtime: await loadLuaRuntime(), source: SRC });
    b.setBreakpoints([7]);
    let r = b.advance();
    expect(r.kind).toBe("paused");
    while (r.kind === "paused") r = b.resume("none");
    a.step();
    expect(b.inspect(1)!.lastEnd).toEqual(a.inspect(1)!.lastEnd);
    expect(b.hashState()).toBe(a.hashState());
    a.dispose();
    b.dispose();
  });
});
