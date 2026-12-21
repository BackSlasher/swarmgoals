// Debugger eval: an expression run as a paused drone, in the paused frame's scope.
// Read-only (actions refused, every change undone), on its own budget, and it never
// changes the run: a run with evals at every pause matches one without.

import { describe, expect, it } from "vitest";
import { LIMITS, makeVM, testHost } from "./testutil";
import { EVAL_BUDGET, JsRuntime, type JsDroneVM } from "./vm";

const SRC = [
  "const PALETTE = [[255, 0, 0], [0, 255, 0]];", // 1
  "const frames = plan().frames;", // 2
  "const seen = {};", // 3
  "let streak = 0;", // 4
  "const list = [];", // 5
  "function bump() { streak++; list.push(streak); seen.k = 1; return streak; }", // 6
  "function spin() { let n = 0; while (true) n++; }", // 7
  "function helper(a) {", // 8
  "  const twice = a * 2;", // 9
  "  const sq = (x) => x * x + twice;", // 10
  "  return sq(a);", // 11
  "}", // 12
  "function step() {", // 13
  "  streak += 1;", // 14
  "  const r = helper(streak + random());", // 15
  "  if (streak % 2) seen[streak] = r;", // 16
  "  log(String(r), JSON.stringify(seen), String(list.length));", // 17
  "  move(1, 0);", // 18
  "}", // 19
].join("\n");

const PLAN = { frames: [[1, 2], [3, 4]] };

function paused(line = 11): JsDroneVM {
  const { vm, load } = makeVM(SRC, {}, testHost(), 7, PLAN);
  expect(load.ok, load.error?.message).toBe(true);
  vm.setBreakpoints([line]);
  expect(vm.step()).toMatchObject({ status: "paused", line });
  return vm;
}

describe("eval while paused", () => {
  it("sees the paused frame's locals and upvalues, the top-level variables and the script's functions", () => {
    const vm = paused(11);
    expect(vm.evaluate("a")).toMatchObject({ ok: true });
    expect(vm.evaluate("twice === a * 2")).toEqual({ ok: true, value: true });
    expect(vm.evaluate("sq(2) - twice")).toEqual({ ok: true, value: 4 });
    expect(vm.evaluate("streak")).toEqual({ ok: true, value: 1 });
    expect(vm.evaluate("PALETTE[1]")).toEqual({ ok: true, value: [0, 255, 0] });
    expect(vm.evaluate("frames.map((f) => f[0] + streak)")).toEqual({ ok: true, value: [2, 4] });
    expect(vm.evaluate("helper(1)")).toEqual({ ok: true, value: 3 });
    expect(vm.evaluate("[pos().x, id()]")).toEqual({ ok: true, value: [3, 100] });
    expect(vm.evaluate("neighbors().length")).toEqual({ ok: true, value: 0 });
    expect(vm.evaluate("{ x: 1, y: [2] }")).toEqual({ ok: true, value: { x: 1, y: [2] } });
  });

  it("refuses actions, assignments and statements, and reports errors as its result", () => {
    const host = testHost();
    const { vm } = makeVM(SRC, {}, host, 7, PLAN);
    vm.setBreakpoints([18]);
    expect(vm.step()).toMatchObject({ status: "paused", line: 18 });
    const logs = host.logs.length;
    expect(vm.evaluate("move(1, 0)")).toEqual({ ok: false, error: "eval is read-only: move() changes the world" });
    expect(vm.evaluate("broadcast('k', 1)")).toEqual({ ok: false, error: "eval is read-only: broadcast() changes the world" });
    expect(vm.evaluate("log('hi')")).toEqual({ ok: false, error: "eval is read-only: log() writes to the log" });
    expect(vm.evaluate("streak = 5")).toEqual({ ok: false, error: "eval is read-only: `streak = 5` changes a variable" });
    expect(vm.evaluate("streak++")).toMatchObject({ ok: false, error: expect.stringMatching(/read-only/) });
    expect(vm.evaluate("1; move(1, 0)")).toMatchObject({ ok: false, error: expect.stringMatching(/one expression|syntax/) });
    expect(vm.evaluate("nope + 1")).toMatchObject({ ok: false, error: expect.stringMatching(/nope/) });
    expect(vm.evaluate("seen.nope.x")).toMatchObject({ ok: false });
    expect(vm.evaluate("frames.push(1)")).toMatchObject({ ok: false, error: expect.stringMatching(/read-only/) });
    expect(vm.evaluate("")).toEqual({ ok: false, error: "type an expression" });
    expect(host.moves).toEqual([]);
    expect(host.broadcasts).toEqual([]);
    expect(host.logs.length).toBe(logs);
    // the drone carries on as if nothing happened
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.moves).toEqual([[1, 0]]);
  });

  it("undoes what called functions change, and says so", () => {
    const vm = paused(11);
    const g = vm.inspectGlobals();
    const mem = vm.memoryUsed();
    const snap = JSON.stringify(vm.snapshot());
    expect(vm.evaluate("bump()")).toEqual({ ok: true, value: 2, undone: true });
    expect(vm.evaluate("bump() + bump()")).toEqual({ ok: true, value: 5, undone: true });
    expect(vm.evaluate("list.slice()")).toEqual({ ok: true, value: [] });
    expect(vm.inspectGlobals()).toEqual(g);
    expect(vm.memoryUsed()).toBe(mem);
    expect(JSON.stringify(vm.snapshot())).toBe(snap);
  });

  it("has its own budget: a runaway eval stops, and the drone's tick is untouched", () => {
    const a = paused(11);
    const b = paused(11);
    expect(a.evaluate("spin()")).toEqual({ ok: false, error: `eval used up its ${EVAL_BUDGET.toLocaleString("en-US")} instructions` });
    expect(a.evaluate("PALETTE.map((p) => p.map((c) => c + 1))")).toMatchObject({ ok: true });
    expect(a.step()).toEqual(b.step());
  });

  it("a local whose declaration hasn't run yet says so", () => {
    const vm = paused(9);
    expect(vm.evaluate("twice")).toEqual({ ok: false, error: "`twice` has no value here: its declaration hasn't run yet, or it is in another block" });
    expect(vm.evaluate("a")).toMatchObject({ ok: true });
  });

  it("only works while paused", () => {
    const { vm } = makeVM(SRC, {}, testHost(), 7, PLAN);
    expect(vm.evaluate("streak")).toEqual({ ok: false, error: "eval works while this drone is paused" });
  });

  it("a level's missing APIs fail to compile, as in the script", () => {
    const rt = new JsRuntime();
    const vm = rt.createDroneVM({ drone: 0, seed: 1, limits: LIMITS, host: testHost(), api: ["move", "log"] }) as JsDroneVM;
    expect(vm.load("let t = 0;\nfunction step() {\n  t++;\n  move(1, 0);\n}", "drone").ok).toBe(true);
    vm.setBreakpoints([4]);
    expect(vm.step()).toMatchObject({ status: "paused" });
    expect(vm.evaluate("t")).toEqual({ ok: true, value: 1 });
    const r = vm.evaluate("neighbors()");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/neighbors/);
  });

  it("is deterministic: a run with evals at every pause matches one without", () => {
    const host1 = testHost();
    const host2 = testHost();
    const one = makeVM(SRC, {}, host1, 7, PLAN).vm;
    const two = makeVM(SRC, {}, host2, 7, PLAN).vm;
    for (const vm of [one, two]) vm.setBreakpoints([9, 11, 16]);
    const evals = ["bump()", "random()", "streak", "neighbors()", "spin()", "move(0, 1)", "list.push(9)", "Object.keys(seen)", "sense()", "frames"];
    for (let tick = 0; tick < 12; tick++) {
      for (const [vm, eval_] of [[one, true], [two, false]] as const) {
        let r = vm.step();
        while (r.status === "paused") {
          if (eval_) for (const e of evals) vm.evaluate(e);
          r = vm.step();
        }
        expect(r.status).toBe("ok");
      }
      expect(host1.logs).toEqual(host2.logs);
      expect(one.inspectGlobals()).toEqual(two.inspectGlobals());
      expect(one.memoryUsed()).toBe(two.memoryUsed());
      const { byteLength: _a, ...s1 } = one.snapshot();
      const { byteLength: _b, ...s2 } = two.snapshot();
      expect(JSON.stringify(s1)).toBe(JSON.stringify(s2));
    }
    expect(host1.moves).toEqual(host2.moves);
  });
});

describe("constantGlobals", () => {
  it("lists the top-level consts still as they were at the end of setup", () => {
    const vm = paused(11);
    expect(vm.constantGlobals().sort()).toEqual(["PALETTE", "frames", "list", "seen"]);
    vm.step();
    vm.step();
    // seen got a key in tick 1 (streak 1 is odd); list never changes; streak is a let
    expect(vm.constantGlobals().sort()).toEqual(["PALETTE", "frames", "list"]);
  });
});
