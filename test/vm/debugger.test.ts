// M2 debugger support in the VM: breakpoints, step into/over/out with call
// depth, call stack and locals of a paused drone.

import { beforeAll, describe, expect, test } from "vitest";
import { loadLuaRuntime, type DroneVM, type LuaRuntime, type StepMode, type StepResult } from "../../src/vm/index";
import { makeVM } from "./helpers";

let rt: LuaRuntime;
beforeAll(async () => {
  rt = await loadLuaRuntime();
});

const SRC = [
  "count = 0", //                          1
  "local scale = 3", //                    2
  "local function helper(a)", //           3
  "  local b = a * scale", //              4
  "  return b", //                         5
  "end", //                                6
  "local function outer(v)", //            7
  "  local w = helper(v) + 1", //          8
  "  return w", //                         9
  "end", //                                10
  "function step()", //                    11
  "  count = count + 1", //                12
  "  local x = outer(count)", //           13
  "  local t = {k = x, nested = {1}}", //  14
  "  log(x)", //                           15
  "end", //                                16
].join("\n");

type Paused = Extract<StepResult, { status: "paused" }>;

function paused(r: StepResult): Paused {
  if (r.status !== "paused") throw new Error(`expected a pause, got ${JSON.stringify(r)}`);
  return r;
}

/** Resume with `mode` until the tick ends; returns the paused lines. */
function drive(vm: DroneVM, mode: StepMode): { lines: number[]; end: StepResult } {
  const lines: number[] = [];
  for (let i = 0; i < 10_000; i++) {
    vm.setStepMode!(mode);
    const r = vm.step();
    if (r.status !== "paused") return { lines, end: r };
    lines.push(r.line);
  }
  throw new Error("tick did not end");
}

describe("breakpoints", () => {
  test("pause only on breakpoint lines, with reason and depth", () => {
    const { vm, host } = makeVM(rt, SRC);
    vm.setBreakpoints!([4, 15]);
    const a = paused(vm.step());
    expect(a).toMatchObject({ line: 4, depth: 3, reason: "breakpoint" });
    const b = paused(vm.step());
    expect(b).toMatchObject({ line: 15, depth: 1, reason: "breakpoint" });
    expect(host.logs).toEqual([]);
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["4"]);
    // every tick
    expect(paused(vm.step()).line).toBe(4);
  });

  test("clearing breakpoints mid-tick runs the rest of the tick", () => {
    const { vm, host } = makeVM(rt, SRC);
    vm.setBreakpoints!([12, 15]);
    expect(paused(vm.step()).line).toBe(12);
    vm.setBreakpoints!([]);
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["4"]);
  });

  test("breakpoints on lines that never run, or out of range, are harmless", () => {
    const { vm } = makeVM(rt, SRC);
    vm.setBreakpoints!([1, 2, 999, 0, -5, 1.5]);
    expect(vm.step()).toMatchObject({ status: "ok" });
  });

  test("not active during load / init", () => {
    const { vm } = makeVM(rt, "x = 1\nfunction init()\n  x = 2\nend\nfunction step()\n  x = x + 1\nend");
    vm.setBreakpoints!([1, 3]);
    expect(vm.load("x = 1\nfunction init()\n  x = 2\nend\nfunction step()\n  x = x + 1\nend", "script").ok).toBe(true);
    expect(vm.step()).toMatchObject({ status: "ok" });
  });

  test("a breakpoint inside a loop pauses on every iteration", () => {
    const { vm } = makeVM(rt, "function step()\n  local s = 0\n  for i = 1, 3 do\n    s = s + i\n  end\nend");
    vm.setBreakpoints!([4]);
    const { lines, end } = drive(vm, "none");
    expect(lines).toEqual([4, 4, 4]);
    expect(end.status).toBe("ok");
  });
});

describe("step modes", () => {
  test("into follows every line, reporting depth", () => {
    const { vm } = makeVM(rt, SRC);
    vm.setStepMode!("into");
    const seen: [number, number][] = [];
    for (;;) {
      const r = vm.step();
      if (r.status !== "paused") break;
      seen.push([r.line, r.depth]);
    }
    expect(seen).toEqual([
      [12, 1],
      [13, 1],
      [8, 2],
      [4, 3],
      [5, 3],
      [9, 2],
      [14, 1],
      [15, 1],
      [16, 1],
    ]);
  });

  test("over stays in the frame; out returns to the caller", () => {
    const { vm } = makeVM(rt, SRC);
    vm.setBreakpoints!([8]);
    expect(paused(vm.step())).toMatchObject({ line: 8, depth: 2 });
    vm.setBreakpoints!([]);
    vm.setStepMode!("over"); // over helper()
    expect(paused(vm.step())).toMatchObject({ line: 9, depth: 2, reason: "step" });
    vm.setStepMode!("out"); // back into step()
    expect(paused(vm.step())).toMatchObject({ line: 14, depth: 1 });
    vm.setStepMode!("over");
    expect(paused(vm.step())).toMatchObject({ line: 15, depth: 1 });
    vm.setStepMode!("out"); // out of step(): the tick ends
    expect(vm.step()).toMatchObject({ status: "ok" });
  });

  test("over a line whose callee has a breakpoint stops at the breakpoint", () => {
    const { vm } = makeVM(rt, SRC);
    vm.setStepMode!("into");
    expect(paused(vm.step()).line).toBe(12);
    expect(paused(vm.step()).line).toBe(13);
    vm.setBreakpoints!([5]);
    vm.setStepMode!("over");
    expect(paused(vm.step())).toMatchObject({ line: 5, reason: "breakpoint", depth: 3 });
  });

  test("over from outside step() pauses at its first line", () => {
    const { vm } = makeVM(rt, SRC);
    vm.setStepMode!("over");
    expect(paused(vm.step())).toMatchObject({ line: 12, depth: 1 });
    vm.setStepMode!("none");
    expect(vm.step()).toMatchObject({ status: "ok" });
  });

  test("setLinePause is step mode into", () => {
    const { vm } = makeVM(rt, SRC);
    vm.setLinePause(true);
    expect(drive(vm, "into").lines).toEqual([12, 13, 8, 4, 5, 9, 14, 15, 16]);
  });

  test("stepping costs no instructions: same counts and results as a plain run", () => {
    const plain = makeVM(rt, SRC);
    const results = [plain.vm.step(), plain.vm.step(), plain.vm.step()];
    const dbg = makeVM(rt, SRC);
    const modes: StepMode[] = ["into", "over", "out", "into", "none"];
    const ends: StepResult[] = [];
    for (let t = 0; t < 3; t++) {
      dbg.vm.setBreakpoints!([4, 14]);
      let k = t;
      let r: StepResult;
      for (;;) {
        dbg.vm.setStepMode!(modes[k++ % modes.length]!);
        r = dbg.vm.step();
        if (r.status !== "paused") break;
        dbg.vm.getLocals!();
        dbg.vm.getCallStack!();
      }
      ends.push(r);
    }
    expect(ends).toEqual(results);
    expect(dbg.host.logs).toEqual(plain.host.logs);
    expect(dbg.vm.memoryUsed()).toBe(plain.vm.memoryUsed());
  });
});

describe("call stack and locals", () => {
  test("frames and locals of the paused frame and its callers", () => {
    const { vm } = makeVM(rt, SRC);
    vm.setBreakpoints!([5]);
    paused(vm.step());
    expect(vm.getCallStack!()).toEqual([
      { frame: 0, name: "helper", what: "Lua", line: 5 },
      { frame: 1, name: "outer", what: "Lua", line: 8 },
      { frame: 2, name: "step", what: "Lua", line: 13 },
    ]);
    const locals = vm.getLocals!();
    expect(locals).toEqual([
      { frame: 0, name: "a", value: 1, kind: "local" },
      { frame: 0, name: "b", value: 3, kind: "local" },
      { frame: 0, name: "scale", value: 3, kind: "upvalue" },
      { frame: 1, name: "v", value: 1, kind: "local" },
      { frame: 1, name: "helper", value: "<function>", kind: "upvalue" },
      // step(): `x` is not in scope yet while its initialiser runs
      { frame: 2, name: "outer", value: "<function>", kind: "upvalue" },
    ]);
  });

  test("tables are shallow; reading locals does not change memory", () => {
    const { vm } = makeVM(rt, SRC);
    vm.setBreakpoints!([15]);
    paused(vm.step());
    const before = vm.memoryUsed();
    const locals = vm.getLocals!();
    expect(vm.memoryUsed()).toBe(before);
    expect(locals.filter((l) => l.frame === 0)).toEqual([
      { frame: 0, name: "x", value: 4, kind: "local" },
      { frame: 0, name: "t", value: { k: 4, nested: "{...}" }, kind: "local" },
      { frame: 0, name: "outer", value: "<function>", kind: "upvalue" },
    ]);
  });

  test("empty when the drone is not suspended", () => {
    const { vm } = makeVM(rt, SRC);
    expect(vm.getLocals!()).toEqual([]);
    expect(vm.getCallStack!()).toEqual([]);
    vm.step();
    expect(vm.getLocals!()).toEqual([]);
  });

  test("available while yielded on budget (drone still thinking)", () => {
    const { vm } = makeVM(rt, "function step()\n  local n = 0\n  for i = 1, 1000 do n = n + i end\nend", {
      limits: { instructionBudget: 100, budgetMode: "yield" },
    });
    expect(vm.step().status).toBe("suspended");
    const names = vm.getLocals!().map((l) => l.name);
    expect(names).toContain("n"); // (`i` is out of scope on the loop's own FORLOOP instruction)
    expect(vm.getCallStack!()).toMatchObject([{ name: "step", line: 3 }]);
  });

  test("works with pcall frames in between", () => {
    const src = "local function f(q)\n  local r = q + 1\n  return r\nend\nfunction step()\n  local ok, v = pcall(f, 41)\nend";
    const { vm } = makeVM(rt, src);
    vm.setBreakpoints!([3]);
    const p = paused(vm.step());
    expect(p.depth).toBe(3); // step -> pcall (C) -> f
    expect(vm.getCallStack!().map((f) => f.what)).toEqual(["Lua", "C", "Lua"]);
    expect(vm.getLocals!().filter((l) => l.frame === 0)).toEqual([
      { frame: 0, name: "q", value: 41, kind: "local" },
      { frame: 0, name: "r", value: 42, kind: "local" },
    ]);
    vm.setStepMode!("out");
    expect(paused(vm.step())).toMatchObject({ line: 7, depth: 1 });
  });
});

describe("other chunks (the level's plan() prelude)", () => {
  // A prelude loaded first under another chunk name, like World does for plan().
  const PRELUDE = ["local P = {n = 7}", "function plan()", "  return P", "end", "function twice(v)", "  local r = v * 2", "  return r", "end"].join("\n");
  const PLAYER = [
    "function step()", //               1
    "  local a = plan().n", //          2
    "  local b = twice(a)", //          3
    "  log(a, b)", //                   4
    "end", //                           5
  ].join("\n");

  function withPrelude() {
    const { vm, host } = makeVM(rt, "-- placeholder");
    expect(vm.load(PRELUDE, "plan").ok).toBe(true);
    expect(vm.load(PLAYER, "script").ok).toBe(true);
    return { vm, host };
  }

  test("step into never lands in another chunk; it steps through it", () => {
    const { vm, host } = withPrelude();
    const { lines, end } = drive(vm, "into");
    expect(lines).toEqual([2, 3, 4, 5]);
    expect(end.status).toBe("ok");
    expect(host.logs).toEqual(["7\t14"]);
  });

  test("breakpoints match only the player's chunk (same line numbers elsewhere are ignored)", () => {
    const { vm } = withPrelude();
    vm.setBreakpoints!([3, 6, 7]); // prelude lines 3, 6, 7 run too
    const { lines } = drive(vm, "none");
    expect(lines).toEqual([3]);
  });

  test("over and out behave as if the other chunk were native code", () => {
    const { vm } = withPrelude();
    vm.setBreakpoints!([3]);
    expect(paused(vm.step())).toMatchObject({ line: 3, depth: 1 });
    vm.setBreakpoints!([]);
    vm.setStepMode!("into"); // into twice(): no player line inside, so on to line 4
    expect(paused(vm.step())).toMatchObject({ line: 4, depth: 1 });
    vm.setStepMode!("out");
    expect(vm.step().status).toBe("ok");
  });
});
