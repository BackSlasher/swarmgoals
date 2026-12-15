import { beforeAll, describe, expect, test } from "vitest";
import { loadLuaRuntime, type DroneVM, type LuaRuntime, type StepResult } from "../../src/vm/index";
import { makeVM } from "./helpers";

let rt: LuaRuntime;
beforeAll(async () => {
  rt = await loadLuaRuntime();
});

const STEP_INTO = [
  "function helper(a)", //    1
  "  local b = a * 2", //     2
  "  return b", //            3
  "end", //                   4
  "function step()", //       5
  "  local x = 1", //         6
  "  local y = helper(x)", // 7
  "  log(y)", //              8
  "end", //                   9
].join("\n");

/** step() until the tick ends, collecting paused lines. */
function runTick(vm: DroneVM): { lines: number[]; end: StepResult } {
  const lines: number[] = [];
  for (let i = 0; i < 10_000; i++) {
    const r = vm.step();
    if (r.status !== "paused") return { lines, end: r };
    lines.push(r.line);
  }
  throw new Error("tick did not end");
}

describe("line pause", () => {
  test("pauses before each new line, stepping into called functions", () => {
    const { vm, host } = makeVM(rt, STEP_INTO);
    vm.setLinePause(true);
    const { lines, end } = runTick(vm);
    expect(lines).toEqual([6, 7, 2, 3, 8, 9]);
    expect(end.status).toBe("ok");
    expect(host.logs).toEqual(["2"]);
    // log() runs only once the paused line 8 is resumed
  });

  test("side effects happen in line order", () => {
    const { vm, host } = makeVM(rt, "function step()\n  log('a')\n  log('b')\nend");
    vm.setLinePause(true);
    expect(vm.step()).toMatchObject({ status: "paused", line: 2 });
    expect(host.logs).toEqual([]);
    expect(vm.step()).toMatchObject({ status: "paused", line: 3 });
    expect(host.logs).toEqual(["a"]);
    expect(vm.step()).toMatchObject({ status: "paused", line: 4 });
    expect(host.logs).toEqual(["a", "b"]);
    expect(vm.step()).toMatchObject({ status: "ok" });
  });

  test("loops pause on every iteration (jump back to the same line)", () => {
    const { vm } = makeVM(rt, "function step()\n  for i = 1, 3 do\n    local z = i\n  end\nend");
    vm.setLinePause(true);
    const { lines } = runTick(vm);
    expect(lines).toEqual([2, 3, 2, 3, 2, 3, 2, 5]);
  });

  test("turning the pause off mid-tick runs the rest of the tick", () => {
    const { vm, host } = makeVM(rt, STEP_INTO);
    vm.setLinePause(true);
    expect(vm.step()).toMatchObject({ status: "paused", line: 6 });
    vm.setLinePause(false);
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["2"]);
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["2", "2"]);
  });

  test("a debug session uses exactly the same instructions as a normal run", () => {
    const src = `function step()
      local s = 0
      for i = 1, 50 do
        s = s + i
      end
      log(s)
    end`;
    const normal = makeVM(rt, src).vm.step();
    const { vm } = makeVM(rt, src);
    vm.setLinePause(true);
    const { end } = runTick(vm);
    expect(end).toEqual(normal);
  });

  test("paused results carry the running instruction count of the tick", () => {
    const { vm } = makeVM(rt, STEP_INTO);
    vm.setLinePause(true);
    let last = 0;
    for (;;) {
      const r = vm.step();
      if (r.status !== "paused") {
        expect((r as { instructions: number }).instructions).toBeGreaterThanOrEqual(last);
        break;
      }
      expect(r.instructions).toBeGreaterThan(last);
      last = r.instructions;
    }
  });

  test("coexists with the budget in abort mode (budget spans the whole paused tick)", () => {
    const src = "function step()\n  local i = 0\n  while true do\n    i = i + 1\n  end\nend";
    const { vm } = makeVM(rt, src, { limits: { instructionBudget: 50, budgetMode: "abort" } });
    vm.setLinePause(true);
    const { lines, end } = runTick(vm);
    expect(end).toMatchObject({ status: "budget", instructions: 50 });
    expect(lines.length).toBeGreaterThan(5);
    // `while true` has no instruction of its own: the loop is line 4 plus a jump back
    expect(lines.slice(0, 4)).toEqual([2, 4, 4, 4]);
    // and the next tick starts at the top again
    expect(vm.step()).toMatchObject({ status: "paused", line: 2 });
  });

  test("coexists with the budget in yield mode: same outcome as without pauses", () => {
    const src = "calls = 0\nfunction step()\n  calls = calls + 1\n  local s = 0\n  for i = 1, 40 do\n    s = s + i\n  end\n  log(s, calls)\nend";
    const limits = { instructionBudget: 30, budgetMode: "yield" as const };

    const plain = makeVM(rt, src, { limits });
    const plainResults: StepResult[] = [];
    for (;;) {
      const r = plain.vm.step();
      plainResults.push(r);
      if (r.status !== "suspended") break;
    }

    const dbg = makeVM(rt, src, { limits });
    dbg.vm.setLinePause(true);
    const dbgResults: StepResult[] = [];
    for (;;) {
      const { end } = runTick(dbg.vm);
      dbgResults.push(end);
      if (end.status !== "suspended") break;
    }
    expect(dbgResults).toEqual(plainResults);
    expect(dbg.host.logs).toEqual(plain.host.logs);
    expect(plain.host.logs).toEqual(["820\t1"]);
  });
});

describe("errors", () => {
  test("runtime error reports the line, a traceback, and the drone stays usable", () => {
    const { vm, host } = makeVM(
      rt,
      [
        "ticks = 0", //                         1
        "local function bad(t)", //             2
        "  return t.field.sub", //              3
        "end", //                               4
        "function step()", //                   5
        "  ticks = ticks + 1", //               6
        "  if ticks == 1 then bad({}) end", //  7
        "  log('tick', ticks)", //              8
        "end", //                               9
      ].join("\n"),
    );
    const r = vm.step();
    expect(r.status).toBe("error");
    if (r.status === "error") {
      expect(r.error.message).toBe("script:3: attempt to index a nil value (field 'field')");
      expect(r.error.line).toBe(3);
      expect(r.error.traceback).toContain("script:3: in upvalue 'bad'");
      expect(r.error.traceback).toContain("script:7: in function 'step'");
    }
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["tick\t2"]);
  });

  test("error() with a non-string value", () => {
    const { vm } = makeVM(rt, "function step()\n  error({code = 1})\nend");
    const r = vm.step();
    expect(r).toMatchObject({ status: "error", error: { message: "(error object is a table value)", line: 2 } });
  });

  test("error with level 2 points at the caller", () => {
    const { vm } = makeVM(rt, "local function check(v)\n  if not v then error('bad value', 2) end\nend\nfunction step()\n  check(false)\nend");
    const r = vm.step();
    expect(r).toMatchObject({ status: "error", error: { message: "script:5: bad value" } });
  });

  test("custom chunk names are used in messages", () => {
    const vm = rt.createDroneVM({
      drone: 0,
      seed: 0,
      limits: { instructionBudget: 1000, budgetMode: "abort", memoryCap: 1 << 20 },
      host: makeVM(rt, "").host,
    });
    expect(vm.load("function step()\n  error('x')\nend", "scout.lua").ok).toBe(true);
    expect(vm.step()).toMatchObject({ status: "error", error: { message: "scout.lua:2: x", line: 2 } });
  });
});

describe("inspectGlobals", () => {
  test("shows the script's own primitives and shallow tables, not builtins or functions", () => {
    const { vm } = makeVM(
      rt,
      `counter = 3
      name = "scout"
      ratio = 0.5
      flag = false
      target = {x = 4, y = 7, path = {1, 2}, fn = print}
      list = {10, 20}
      function step() counter = counter + 1 end
      local hidden = 1`,
    );
    vm.step();
    const g = vm.inspectGlobals();
    expect(g).toEqual({
      counter: 4,
      name: "scout",
      ratio: 0.5,
      flag: false,
      target: { x: 4, y: 7, path: "{...}", fn: "<function>" },
      list: { "1": 10, "2": 20 },
    });
  });

  test("reassigned builtins show up; works while paused; does not change memory", () => {
    const { vm } = makeVM(rt, "move = 5\nfunction step()\n  a = 1\n  b = 2\nend");
    vm.setLinePause(true);
    vm.step();
    vm.step();
    const before = vm.memoryUsed();
    expect(vm.inspectGlobals()).toEqual({ move: 5, a: 1 });
    expect(vm.memoryUsed()).toBe(before);
  });
});
