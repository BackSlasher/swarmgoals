// The setup phase (every drone's top-level code and init(), before tick 1) is
// debuggable like step(): with `deferSetup`, the first advance() runs it through
// the same resumable path as a tick, so breakpoints, step commands, the call
// stack and locals work there too, drone by drone in id order. A debugged setup
// ends in exactly the state an eager one does.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyTestCase } from "../../src/engine/testcase";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { gatherLevel } from "../../src/engine/levels";
import { levelById } from "../../src/levels/index";
import { createJsRuntime } from "../../src/worker/jsRuntime";

const headCount = levelById("head-count")!;
const hc = applyTestCase(headCount.config, headCount.tests[0]!);
const solution = readFileSync(new URL("../../src/levels/solutions/head_count.js", import.meta.url), "utf8");
const lineOf = (src: string, text: string) => src.split("\n").findIndex((l) => l.includes(text)) + 1;
const ME = lineOf(solution, "const me = plan()[rank];");
const RANK = lineOf(solution, "if (n.dx < 0) rank += 1;");
const STEP_FIRST = lineOf(solution, "const { x, y } = pos();");

function world(level: LevelConfig, seed: number, source: string, deferSetup = true) {
  return new World({ level, seed, runtime: createJsRuntime(), source, chunkName: "drone", deferSetup });
}

function fingerprint(w: World) {
  const drones = [];
  for (let id = 0; id < w.droneCount; id++) {
    const d = w.inspect(id)!;
    drones.push({ globals: d.globals, memoryUsed: d.memoryUsed, instructions: d.instructionsLastTick, log: d.log, events: d.events, status: d.status, vmState: d.vmState });
  }
  return { hash: w.hashState(), tick: w.tick, snapshot: w.snapshot(), drones };
}

describe("debugging the setup phase (top-level code)", () => {
  it("a top-level breakpoint pauses in drone 0, then drone 1, with locals and top-level variables", () => {
    expect(ME).toBeGreaterThan(0);
    const w = world(hc.level, hc.seed, solution);
    expect(w.setupDone).toBe(false);
    expect(w.midTick).toBe(false);
    w.setBreakpoints([ME]);
    let r = w.advance();
    expect(r).toEqual({ kind: "paused", pause: expect.objectContaining({ tick: 0, droneId: 0, line: ME, depth: 1, reason: "breakpoint" }) });
    expect(w.midTick).toBe(true);
    expect(w.inSetup).toBe(true);
    expect(w.tick).toBe(0);
    const d0 = w.inspect(0)!;
    expect(d0.paused).toMatchObject({ tick: 0, droneId: 0, line: ME });
    expect(d0.callStack).toEqual([{ frame: 0, name: "(top level)", what: "JS", line: ME }]);
    expect(d0.globals).toHaveProperty("rank");
    expect(d0.globals).not.toHaveProperty("me"); // not initialised yet
    // drone 1 has not run its top level yet
    expect(w.inspect(1)!.globals).toEqual({});

    r = w.resume("none");
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 0, droneId: 1, line: ME, reason: "breakpoint" } });
    expect(w.inspect(0)!.globals).toHaveProperty("me"); // drone 0 finished setup
    expect(w.inspect(0)!.paused).toBeNull();
    w.dispose();
  });

  it("locals of the top-level frame are visible (a loop variable)", () => {
    const w = world(hc.level, hc.seed, solution);
    w.setBreakpoints([RANK]);
    const r = w.advance();
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 0, droneId: 0, line: RANK } });
    const names = w.inspect(0)!.locals!.map((l) => l.name);
    expect(names).toContain("n");
    w.dispose();
  });

  it("step into enters a helper called from the top level; stepping off the end of setup follows into tick 1", () => {
    const src = [
      "function helper(a) {", // 1
      "  const b = a * 2;", // 2
      "  return b + 1;", // 3
      "}", // 4
      "const v = helper(id());", // 5
      "", // 6
      "function step() {", // 7
      "  move(0, 0);", // 8
      "}", // 9
    ].join("\n");
    const level = { ...gatherLevel(4), goal: undefined };
    const w = world(level, 1, src);
    w.setBreakpoints([5]);
    let r = w.advance();
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 0, droneId: 0, line: 5, depth: 1 } });
    w.setBreakpoints([]);
    r = w.resume("into");
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 0, droneId: 0, line: 2, depth: 2, reason: "step" } });
    const ins = w.inspect(0)!;
    expect(ins.callStack).toEqual([
      { frame: 0, name: "helper", what: "JS", line: 2 },
      { frame: 1, name: "(top level)", what: "JS", line: 5 },
    ]);
    expect(ins.locals).toContainEqual({ frame: 0, name: "a", value: 0, kind: "local" });
    r = w.resume("over");
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 0, droneId: 0, line: 3, depth: 2 } });
    // out of helper: no more top-level lines, so its setup ends; stepping follows it to step() in tick 1
    r = w.resume("out");
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 1, droneId: 0, line: 8, depth: 1, reason: "step" } });
    expect(w.setupDone).toBe(true);
    expect(w.tick).toBe(0);
    expect(w.inspect(0)!.globals).toEqual({ v: 1 });
    w.dispose();
  });

  it("step into from the start pauses the chosen drone at its first top-level line", () => {
    const w = world(hc.level, hc.seed, solution);
    const r = w.resume("into", 2);
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 0, droneId: 2, line: lineOf(solution, "let rank = 0;"), reason: "step" } });
    w.dispose();
  });

  it("continuing past setup reaches step() breakpoints, and the run ends where a straight run does", () => {
    const straight = world(hc.level, hc.seed, solution, false);
    straight.run(40);
    const w = world(hc.level, hc.seed, solution);
    w.setBreakpoints([ME, STEP_FIRST]);
    const n = w.droneCount;
    for (let i = 0; i < n; i++) {
      const r = i === 0 ? w.advance() : w.resume("none");
      expect(r).toMatchObject({ kind: "paused", pause: { tick: 0, droneId: i, line: ME } });
    }
    const r = w.resume("none");
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 1, droneId: 0, line: STEP_FIRST } });
    expect(w.setupDone).toBe(true);
    w.setBreakpoints([]);
    w.resume("none");
    while (w.tick < 40 && !w.outcome) w.advance();
    expect(fingerprint(w)).toEqual(fingerprint(straight));
    straight.dispose();
    w.dispose();
  });

  it("a deferred setup run without pauses equals the eager one, tick for tick", () => {
    const a = world(hc.level, hc.seed, solution, false);
    const b = world(hc.level, hc.seed, solution);
    expect(a.setupDone).toBe(true);
    b.step();
    a.step();
    expect(fingerprint(b)).toEqual(fingerprint(a));
    a.run(100);
    b.run(100);
    expect(fingerprint(b)).toEqual(fingerprint(a));
    expect(b.outcome).toEqual(a.outcome);
    a.dispose();
    b.dispose();
  });

  it("a runtime error in top-level code is a load error when setup runs, with the same message, and fries the drone", () => {
    const src = "const x = null;\nconst y = x.foo;\nfunction step() {}\n";
    const level = { ...gatherLevel(3), goal: undefined };
    const eager = world(level, 1, src, false);
    const w = world(level, 1, src);
    expect(w.loadErrors()).toEqual([]); // compiles fine; nothing has run yet
    // a breakpoint before the error, then continue
    w.setBreakpoints([1]);
    expect(w.advance()).toMatchObject({ kind: "paused", pause: { tick: 0, droneId: 0, line: 1 } });
    for (let k = 0; k < 2; k++) expect(w.resume("none")).toMatchObject({ kind: "paused", pause: { droneId: k + 1, line: 1 } });
    expect(w.resume("none").kind).toBe("tick");
    expect(w.setupDone).toBe(true);
    const errs = w.loadErrors();
    expect(errs).toHaveLength(3);
    expect(errs[0]!.message).toMatch(/^drone:2: /);
    expect(errs).toEqual(eager.loadErrors());
    const d = w.inspect(0)!;
    expect(d.vmState).toBe("fried");
    expect(d.lastError).toMatchObject({ kind: "load", tick: 0, line: 2 });
    expect(w.snapshot().stats).toEqual({ ...eager.snapshot().stats });
    eager.step();
    expect(w.hashState()).toBe(eager.hashState());
  });

  it("compile errors are known at once; running out of budget at the top level keeps its message", () => {
    const level: LevelConfig = { ...gatherLevel(2), goal: undefined };
    const bad = world(level, 1, "function step() {\n  let = ;\n}\n");
    expect(bad.loadErrors()).toHaveLength(2);
    expect(bad.loadErrors()[0]!.message).toMatch(/^drone:2: /);
    const loop = "let i = 0;\nwhile (true) { i += 1; }\nfunction step() {}\n";
    for (const vm of [level.vm, { instructionBudget: 2000, budgetMode: "yield" as const, memoryCap: 1 << 20 }]) {
      const l = { ...level, vm };
      const eager = world(l, 1, loop, false);
      const w = world(l, 1, loop);
      w.advance();
      expect(w.loadErrors()).toEqual(eager.loadErrors());
      expect(w.loadErrors()[0]!.message).toMatch(/the top level used up the whole instruction budget/);
    }
    const noStep = world(level, 1, "const a = 1;\n");
    noStep.step();
    expect(noStep.loadErrors()[0]!.message).toMatch(/define `function step\(\) \{ \.\.\. \}`/);
  });

  it("checkpoints: refused mid-setup; one taken before setup restores and replays exactly", () => {
    const w = world(hc.level, hc.seed, solution);
    const cp = w.checkpoint()!;
    w.setBreakpoints([ME]);
    w.advance();
    w.resume("none");
    expect(() => w.checkpoint()).toThrow(/tick boundary/);
    w.restore(cp);
    expect(w.midTick).toBe(false);
    expect(w.setupDone).toBe(false);
    expect(w.paused).toBeNull();
    w.run(30);
    const fresh = world(hc.level, hc.seed, solution, false);
    fresh.run(30);
    expect(fingerprint(w)).toEqual(fingerprint(fresh));
  });

  describe("only reads work in setup; actions throw", () => {
    const level = () => ({ ...gatherLevel(3), goal: undefined });
    const calls: [string, string][] = [
      ["move", "move(1, 0);"],
      ["stop", "stop();"],
      ["broadcast", 'broadcast("k", 1);'],
      ["light", "light(255, 0, 0);"],
      ["status", 'status("hi");'],
    ];
    for (const [fn, call] of calls) {
      it(`${fn}() in top-level code is a load error with a friendly message`, () => {
        const src = `const a = id();\n${call}\nfunction step() {}\n`;
        const w = world(level(), 1, src, false);
        const errs = w.loadErrors();
        expect(errs).toHaveLength(3);
        expect(errs[0]!.message).toBe(`drone:2: ${fn}() only works inside step(): top-level code runs once, before tick 1. Call it from step() instead.`);
        expect(w.inspect(0)!.vmState).toBe("fried");
        expect(w.inspect(0)!.lastError).toMatchObject({ kind: "load", line: 2, tick: 0 });
        // nothing happened to the world
        expect(w.snapshot().drones.every((d) => d.led.every((c) => c === 0) && d.status === "")).toBe(true);
        w.dispose();
      });
    }

    it("the debugger can pause on the action line, and continuing reports the error", () => {
      const src = "function paint() {\n  light(1, 2, 3);\n}\npaint();\nfunction step() {}\n";
      const w = world(level(), 1, src);
      w.setBreakpoints([2]);
      expect(w.runSetup()).toMatchObject({ tick: 0, droneId: 0, line: 2, depth: 2 });
      expect(w.inspect(0)!.callStack!.map((f) => f.name)).toEqual(["paint", "(top level)"]);
      w.setBreakpoints([]);
      expect(w.runSetup()).toBeNull();
      expect(w.loadErrors()[0]!.message).toMatch(/^drone:2: light\(\) only works inside step\(\)/);
      w.dispose();
    });

    it("init() follows the same rule", () => {
      const w = world(level(), 1, "function init() {\n  move(0, 1);\n}\nfunction step() {}\n", false);
      expect(w.loadErrors()[0]!.message).toMatch(/^drone:2: move\(\) only works inside step\(\)/);
      w.dispose();
    });

    it("a helper that acts is fine when step() calls it: the rule is the phase, not the function", () => {
      const src = "function go() {\n  light(9, 9, 9);\n  status(\"going\");\n  broadcast(\"k\", id());\n  move(1, 0);\n}\nfunction step() {\n  go();\n}\n";
      const w = world({ ...gatherLevel(1), goal: undefined }, 1, src, false);
      expect(w.loadErrors()).toEqual([]);
      w.step();
      expect(w.snapshot().drones[0]).toMatchObject({ led: [9, 9, 9], status: "going", mdx: 1 });
      expect(w.outcome).toBeNull();
      w.dispose();
    });

    it("reads work in setup: id, pos, neighbors, plan, random, and log", () => {
      const src = [
        "const me = id();",
        "const { x: x0, y: y0 } = pos();",
        "const nb = neighbors().length;",
        "const row = plan()[me];",
        "const r = random();",
        'log("set up", me, x0, y0, nb);',
        "function step() {}",
      ].join("\n");
      // every game built-in: Head count's own api has no random() (it arrives in 1-7)
      const w = world({ ...hc.level, api: undefined }, hc.seed, src, false);
      expect(w.loadErrors()).toEqual([]);
      const d = w.inspect(2)!;
      expect(d.globals).toMatchObject({ me: 2, nb: hc.level.droneCount - 1 });
      expect(typeof d.globals.r).toBe("number");
      expect(d.globals.row).toEqual(expect.objectContaining({ x: expect.any(Number) }));
      expect(d.log).toEqual([{ tick: 0, text: expect.stringMatching(/^set up 2 /) }]);
      w.dispose();
    });
  });
});
