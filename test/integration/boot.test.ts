// Staggered boot (LevelConfig.boot, per test case): a drone runs no code until
// its boot tick. Then its top-level code runs (debuggable, like the setup
// phase), followed at once by its first step(). Before that it sits dark in its
// cell and neighbours list it with empty data.

import { describe, expect, it } from "vitest";
import { LevelError, normalizeLevel } from "../../src/engine/level";
import { applyTestCase } from "../../src/engine/testcase";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { createJsRuntime } from "../../src/worker/jsRuntime";

function level(boot?: number[], extra: Partial<LevelConfig> = {}): LevelConfig {
  return {
    width: 8,
    height: 6,
    droneCount: 3,
    spawn: { mode: "fixed", cells: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }] },
    comm: { range: 3, latency: 1 },
    moveMode: "4way",
    vm: { instructionBudget: 50_000, budgetMode: "abort", memoryCap: 512 * 1024 },
    maxTicks: 60,
    ...(boot ? { boot } : {}),
    ...extra,
  };
}

const world = (lv: LevelConfig, source: string, deferSetup = false) => new World({ level: lv, seed: 1, runtime: createJsRuntime(), source, chunkName: "drone", deferSetup });

// Every tick each drone says how many ticks it has run, and logs what it hears.
const SRC = [
  "let t = 0;", // 1
  'log(`boot ${id()}`);', // 2
  "function step() {", // 3
  "  t += 1;", // 4
  '  broadcast("t", t);', // 5
  "  light(255, 255, 255);", // 6
  '  const heard = neighbors().map((n) => `${n.id}:${n.data.t ?? "-"}`).join(" ");', // 7
  "  log(heard);", // 8
  "}", // 9
].join("\n");

const lineOf = (text: string) => SRC.split("\n").findIndex((l) => l.includes(text)) + 1;

describe("staggered boot", () => {
  it("a late drone runs neither its top level nor step() before its boot tick, and is dark", () => {
    const w = world(level([1, 5, 1]), SRC);
    expect(w.loadErrors()).toEqual([]);
    expect(w.inspect(1)!.globals).toEqual({}); // top level not run yet
    expect(w.inspect(1)!.log).toEqual([]);
    expect(w.inspect(0)!.log.map((l) => l.text)).toEqual(["boot 0"]);
    expect(w.snapshot().drones.map((d) => d.booting ?? false)).toEqual([false, true, false]);
    expect(w.inspect(1)).toMatchObject({ bootTick: 5, booting: true, alive: true });
    expect(w.inspect(0)).not.toHaveProperty("bootTick");
    w.run(4);
    const before = w.snapshot().drones[1]!;
    expect(before).toMatchObject({ booting: true, led: [0, 0, 0], x: 2, y: 0, alive: true });
    expect(w.inspect(1)!.log).toEqual([]);
    expect(w.snapshot().drones[0]!.led).toEqual([255, 255, 255]);
    w.step(); // tick 5: boots, runs the top level, then step()
    expect(w.snapshot().drones[1]).not.toHaveProperty("booting");
    expect(w.inspect(1)!.log.map((l) => [l.tick, l.text])).toEqual([
      [5, "boot 1"],
      [5, "0:4 2:4"],
    ]);
    expect(w.inspect(1)).toMatchObject({ bootTick: 5, booting: false, globals: { t: 1 } });
    expect(w.inspect(0)!.globals).toEqual({ t: 5 });
    w.dispose();
  });

  it("neighbours list a booting drone with empty data until it has broadcast", () => {
    const w = world(level([1, 5, 1]), SRC);
    w.run(6);
    const heard = w.inspect(0)!.log.filter((l) => l.tick > 0).map((l) => [l.tick, l.text]);
    expect(heard).toEqual([
      [1, "1:- 2:-"],
      [2, "1:- 2:1"],
      [3, "1:- 2:2"],
      [4, "1:- 2:3"],
      [5, "1:- 2:4"], // drone 1 broadcasts for the first time in tick 5
      [6, "1:1 2:5"],
    ]);
    w.dispose();
  });

  it("a booting drone occupies its cell: flying into it is a collision", () => {
    const src = "function step() {\n  if (id() === 0) move(1, 0);\n}\n";
    const w = world(level([1, 9, 1]), src);
    const o = w.run(5);
    expect(o).toMatchObject({ kind: "crash", tick: 1, crashes: [{ reason: "blocked", drones: [0, 1] }] });
    w.dispose();
  });

  it("actions in a late top level are an error at the boot tick; with onError \"end\" the run ends", () => {
    const w = world(level([1, 3, 1]), "if (id() === 1) light(1, 2, 3);\nfunction step() {}\n");
    expect(w.loadErrors()).toEqual([]);
    const o = w.run(10);
    expect(o).toMatchObject({ kind: "crash", tick: 3, crashes: [{ reason: "error", drones: [1], line: 1 }] });
    if (o?.kind !== "crash") throw new Error("expected a crash");
    expect(o.crashes[0]!.message).toBe("drone:1: light() only works inside step(): top-level code runs once, when the drone boots (tick 3). Call it from step() instead.");
    expect(w.inspect(1)!.vmState).toBe("fried");
    w.dispose();
  });

  it("boot ticks are deterministic, and a drone's own tick count starts at its boot", () => {
    const a = world(level([1, 5, 9]), SRC);
    const b = world(level([1, 5, 9]), SRC);
    const c = world(level(), SRC);
    a.run(12);
    b.run(12);
    c.run(12);
    expect(a.hashState()).toBe(b.hashState());
    expect(a.inspect(2)!.globals).toEqual({ t: 4 });
    expect(c.inspect(2)!.globals).toEqual({ t: 12 });
    for (const w of [a, b, c]) w.dispose();
  });

  it("the debugger pauses in a late drone's top level at its boot tick, and the run ends where a straight run does", () => {
    const straight = world(level([1, 4, 1]), SRC);
    straight.run(8);
    const w = world(level([1, 4, 1]), SRC, true);
    w.setBreakpoints([lineOf("log(`boot")]);
    let r = w.advance();
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 0, droneId: 0 } });
    expect(r.kind === "paused" && r.pause.booting).toBeFalsy();
    r = w.resume("none");
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 0, droneId: 2 } }); // drone 1 boots later
    r = w.resume("none");
    expect(r.kind).toBe("tick");
    while (r.kind === "tick" && w.tick < 3) r = w.advance();
    r = w.advance(); // tick 4: drone 1 boots
    expect(r).toEqual({ kind: "paused", pause: { tick: 4, droneId: 1, line: 2, depth: 1, reason: "breakpoint", instructions: expect.any(Number), booting: true } });
    expect(w.inSetup).toBe(true);
    expect(w.midTick).toBe(true);
    expect(() => w.checkpoint()).toThrow(/tick boundary/);
    const d1 = w.inspect(1)!;
    expect(d1.callStack).toEqual([{ frame: 0, name: "(top level)", what: "JS", line: 2 }]);
    expect(d1.paused).toMatchObject({ booting: true, tick: 4 });
    expect(w.inspect(0)!.tickIntent).not.toBeNull(); // drone 0 ran this tick already
    expect(w.inspect(2)!.tickIntent).toBeNull();
    // step into: off the end of the top level and into step()'s first line, same tick
    r = w.resume("into");
    while (r.kind === "paused" && r.pause.line < 3) r = w.resume("into");
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 4, droneId: 1, line: 4 } });
    expect(r.kind === "paused" && r.pause.booting).toBeFalsy();
    w.setBreakpoints([]);
    r = w.resume("none");
    while (w.tick < 8) w.step();
    expect(w.hashState()).toBe(straight.hashState());
    for (const id of [0, 1, 2]) expect(w.inspect(id)!.globals).toEqual(straight.inspect(id)!.globals);
    w.dispose();
    straight.dispose();
  });

  it("checkpoints taken before a drone boots restore and replay exactly", () => {
    const w = world(level([1, 6, 3]), SRC);
    if (!w.canCheckpoint) return;
    w.run(2);
    const cp = w.checkpoint()!;
    w.run(8);
    const hash = w.hashState();
    const globals = [0, 1, 2].map((id) => w.inspect(id)!.globals);
    w.restore(cp);
    expect(w.snapshot().drones.map((d) => d.booting ?? false)).toEqual([false, true, true]);
    expect(w.inspect(1)!.globals).toEqual({});
    w.run(8);
    expect(w.hashState()).toBe(hash);
    expect([0, 1, 2].map((id) => w.inspect(id)!.globals)).toEqual(globals);
    w.dispose();
  });

  it("a test case can give the boot ticks; levels reject malformed ones", () => {
    const base = level();
    expect(applyTestCase(base, { name: "T", boot: [1, 2, 3] }).level.boot).toEqual([1, 2, 3]);
    expect(applyTestCase(base, { name: "T" }).level).toBe(base);
    expect(() => normalizeLevel(level([1, 2]))).toThrow(LevelError);
    expect(() => normalizeLevel(level([1, 2]))).toThrow(/one boot tick per drone \(3\)/);
    expect(() => normalizeLevel(level([1, 0, 2]))).toThrow(/boot\[1\] must be an integer tick >= 1/);
    expect(() => normalizeLevel(level([1, 2.5, 2]))).toThrow(/boot\[1\]/);
    expect(() => normalizeLevel(level([1, 1, 1]))).not.toThrow();
  });
});
