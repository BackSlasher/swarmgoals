// M2 debugger acceptance: pausing mid-tick, stepping and inspecting never
// change the simulation. A run driven through breakpoints and step commands
// must end in exactly the same state as a straight run.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gatherLevel } from "../../src/engine/levels";
import { Xoshiro128ss } from "../../src/engine/prng";
import type { LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { applyTestCase } from "../../src/engine/testcase";
import { levelById } from "../../src/levels/index";
import { loadLuaRuntime, type StepMode } from "../../src/vm/index";

const gather = readFileSync(new URL("../../scripts/gather.lua", import.meta.url), "utf8");

async function makeWorld(level: LevelConfig, seed: number, source = gather) {
  return new World({ level, seed, runtime: await loadLuaRuntime(), source, chunkName: "drone" });
}

/** Everything observable about a world, for comparing runs. */
function fingerprint(w: World) {
  const drones = [];
  for (let id = 1; id <= w.droneCount; id++) {
    const d = w.inspect(id)!;
    drones.push({ globals: d.globals, memoryUsed: d.memoryUsed, instructions: d.instructionsLastTick, log: d.log, events: d.events, status: d.status });
  }
  return { hash: w.hashState(), tick: w.tick, snapshot: w.snapshot(), drones };
}

interface DebugStats {
  pauses: number;
  drones: Set<number>;
  lines: Set<number>;
  maxDepth: number;
  midTickPauses: number;
  byMode: Record<StepMode, number>;
}

/** Drive `w` to tick `ticks` through breakpoints and pseudo-random step commands. */
function debugRun(w: World, ticks: number, opts: { maxPauses: number; seed: number; breakpoints?: number[] }): DebugStats {
  const rng = Xoshiro128ss.fromSeed(opts.seed);
  const stats: DebugStats = { pauses: 0, drones: new Set(), lines: new Set(), maxDepth: 0, midTickPauses: 0, byMode: { none: 0, into: 0, over: 0, out: 0 } };
  // step()'s first line, inside occupied(), the commit move, a loop body
  const bps = opts.breakpoints ?? [34, 41, 131, 49];
  w.setBreakpoints(bps);
  const modes: StepMode[] = ["into", "into", "over", "out", "none"];
  let r = w.advance();
  while (w.tick < ticks) {
    if (r.kind === "paused") {
      const p = r.pause;
      stats.pauses++;
      stats.drones.add(p.droneId);
      stats.lines.add(p.line);
      stats.maxDepth = Math.max(stats.maxDepth, p.depth);
      if (p.droneId > 1) stats.midTickPauses++;
      expect(w.paused).toEqual(p);
      expect(w.midTick).toBe(true);
      // Inspect like the UI does: globals, locals, stack, snapshot, hash.
      const ins = w.inspect(p.droneId)!;
      expect(ins.paused).toEqual(p);
      expect(ins.callStack!.length).toBeGreaterThanOrEqual(1);
      w.inspect(1 + rng.range(0, w.droneCount - 1));
      w.snapshot();
      w.hashState();
      if (stats.pauses >= opts.maxPauses) {
        w.setBreakpoints([]);
        r = w.resume("none");
        continue;
      }
      // Now and then move the breakpoints around while paused.
      if (rng.range(1, 20) === 1) w.setBreakpoints(rng.range(0, 1) ? bps : bps.filter(() => rng.range(0, 1) === 1));
      const mode = modes[rng.range(0, modes.length - 1)]!;
      stats.byMode[mode]++;
      r = w.resume(mode);
    } else {
      if (r.outcome) break;
      // Between ticks: sometimes step into a random drone's next tick.
      if (stats.pauses < opts.maxPauses && rng.range(1, 4) === 1) r = w.resume("into", 1 + rng.range(0, w.droneCount - 1));
      else r = w.advance();
    }
  }
  if (r.kind === "paused") throw new Error("ended while paused");
  return stats;
}

describe("debugger determinism (real Lua)", () => {
  it("a run with breakpoints, stepping and inspection ends in exactly the same state as a straight run", async () => {
    const TICKS = 150;
    const level = { ...gatherLevel(20), goal: undefined };
    const straight = await makeWorld(level, 7);
    straight.run(TICKS);
    const expected = fingerprint(straight);

    const dbg = await makeWorld(level, 7);
    const stats = debugRun(dbg, TICKS, { maxPauses: 4000, seed: 99 });
    const got = fingerprint(dbg);

    expect(stats.pauses).toBeGreaterThan(1000);
    expect(stats.drones.size).toBeGreaterThanOrEqual(10);
    expect(stats.lines.size).toBeGreaterThanOrEqual(20);
    expect(stats.maxDepth).toBeGreaterThanOrEqual(2);
    expect(stats.midTickPauses).toBeGreaterThan(500);
    expect(stats.byMode.over).toBeGreaterThan(100);
    expect(stats.byMode.out).toBeGreaterThan(100);
    expect(got.tick).toBe(TICKS);
    expect(got.hash).toBe(expected.hash);
    expect(got).toEqual(expected);
    console.log(
      `[debugger determinism] ${stats.pauses} pauses on ${stats.drones.size} drones, ${stats.lines.size} distinct lines, max depth ${stats.maxDepth}; ` +
        `modes ${JSON.stringify(stats.byMode)}; hash ${expected.hash.toString(16)} == ${got.hash.toString(16)}`,
    );
    straight.dispose();
    dbg.dispose();
  });

  it("same in yield budget mode, where pauses and budget yields interleave across ticks", async () => {
    const TICKS = 40;
    const level: LevelConfig = { ...gatherLevel(12), goal: undefined, vm: { instructionBudget: 400, budgetMode: "yield", memoryCap: 1 << 20 } };
    const straight = await makeWorld(level, 3);
    straight.run(TICKS);
    expect(straight.snapshot().stats.budgetEvents).toBeGreaterThan(50);
    const dbg = await makeWorld(level, 3);
    const stats = debugRun(dbg, TICKS, { maxPauses: 2000, seed: 5 });
    expect(stats.pauses).toBeGreaterThan(500);
    expect(fingerprint(dbg)).toEqual(fingerprint(straight));
  });

  it("does not perturb address-dependent behaviour (pairs() order over table keys)", async () => {
    // Iteration order over table keys depends on heap addresses: the debugger
    // must not allocate anything that would move Lua objects.
    const src = [
      "history = {}", //                                       1
      "function step()", //                                    2
      "  local keys, set, order = {}, {}, {}", //              3
      "  for i = 1, 12 do keys[i] = {n = i} end", //           4
      "  for i = 1, 12 do set[keys[i]] = i end", //            5
      "  for _, v in pairs(set) do", //                        6
      "    order[#order + 1] = v", //                          7
      "  end", //                                              8
      "  history[#history + 1] = {}", //                       9
      "  log(table.concat(order, ','))", //                    10
      "end", //                                                11
    ].join("\n");
    const level: LevelConfig = { ...gatherLevel(8), goal: undefined };
    const straight = await makeWorld(level, 2, src);
    straight.run(30);
    const logs = straight.inspect(1)!.log.map((l) => l.text);
    expect(new Set(logs).size).toBeGreaterThan(1); // the order really does vary with addresses
    const dbg = await makeWorld(level, 2, src);
    const stats = debugRun(dbg, 30, { maxPauses: 600, seed: 11, breakpoints: [4, 7, 10] });
    expect(stats.pauses).toBeGreaterThan(300);
    expect(fingerprint(dbg)).toEqual(fingerprint(straight));
  });

  it("step() completes a tick left paused by advance(), ignoring breakpoints", async () => {
    const level = { ...gatherLevel(10), goal: undefined };
    const a = await makeWorld(level, 1);
    a.run(5);
    const b = await makeWorld(level, 1);
    b.setBreakpoints([34]);
    const r = b.advance();
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 1, droneId: 1, line: 34, depth: 1, reason: "breakpoint" } });
    b.step(); // finishes tick 1
    expect(b.midTick).toBe(false);
    b.run(4);
    expect(b.hashState()).toBe(a.hashState());
  });

  it("stepping off the end of step() follows the same drone into its next tick", async () => {
    const level = { ...gatherLevel(10), goal: undefined };
    const w = await makeWorld(level, 1);
    w.setBreakpoints([135]); // step()'s final `end`
    let r = w.advance();
    expect(r).toMatchObject({ kind: "paused", pause: { droneId: 1, line: 135 } });
    w.setBreakpoints([]);
    r = w.resume("over"); // leaves step(): drones 2..10 run, the tick ends
    expect(r.kind).toBe("tick");
    expect(w.following).toBe(true);
    r = w.advance();
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 2, droneId: 1, line: 34, depth: 1, reason: "step" } });
    // stepping into a drone from a tick boundary
    w.resume("none");
    r = w.resume("into", 4);
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 3, droneId: 4, line: 34 } });
    // inspect a drone that already ran this tick, one that has not, and the paused one
    expect(w.inspect(2)!.tickIntent).not.toBeNull();
    expect(w.inspect(5)!.tickIntent).toBeNull();
    const p = w.inspect(4)!;
    expect(p.paused).toMatchObject({ droneId: 4, line: 34 });
    expect(p.callStack).toEqual([{ frame: 0, name: "step", what: "Lua", line: 34 }]);
    w.dispose();
  });
});

describe("World checkpoints (real Lua)", () => {
  it("restore() returns to exactly the checkpointed state, repeatedly, and from mid-tick", async () => {
    const level = { ...gatherLevel(20), goal: undefined };
    const w = await makeWorld(level, 9);
    w.run(10);
    const cp = w.checkpoint()!;
    expect(cp.tick).toBe(10);
    const at10 = fingerprint(w);
    w.run(15);
    const at25 = fingerprint(w);
    w.restore(cp);
    expect(fingerprint(w)).toEqual(at10);
    w.run(15);
    expect(fingerprint(w)).toEqual(at25);
    // from a mid-tick pause with a drone suspended inside step()
    w.setBreakpoints([131, 41]);
    for (let k = 0; k < 30 && w.advance().kind !== "paused"; k++);
    expect(w.midTick).toBe(true);
    w.restore(cp);
    expect(w.midTick).toBe(false);
    expect(w.paused).toBeNull();
    expect(w.breakpoints).toEqual([]);
    expect(fingerprint(w)).toEqual(at10);
    w.run(15);
    expect(fingerprint(w)).toEqual(at25);
    // a straight run from scratch agrees
    const fresh = await makeWorld(level, 9);
    fresh.run(25);
    expect(fresh.hashState()).toBe(at25.hash);
  });

  it("refuses foreign checkpoints and mid-tick checkpoints", async () => {
    const level = { ...gatherLevel(5), goal: undefined };
    const a = await makeWorld(level, 1);
    const b = await makeWorld(level, 1);
    const cp = a.checkpoint()!;
    expect(() => b.restore(cp)).toThrow(/another world/);
    a.setBreakpoints([34]);
    a.advance();
    expect(() => a.checkpoint()).toThrow(/tick boundary/);
  });
});

describe("Act 1 with plan() (real Lua)", () => {
  const beat = levelById("on-the-beat")!;
  // Tests 2 and 3: shuffled pads (explicit spawn lists in the level file).
  const run1 = applyTestCase(beat.config, beat.tests[1]!);
  const run2 = applyTestCase(beat.config, beat.tests[2]!);
  const solution = readFileSync(new URL("../../src/levels/solutions/on_the_beat.lua", import.meta.url), "utf8");
  // Lines of the reference solution that call plan()-derived data and the slot lookup.
  const lineOf = (text: string) => solution.split("\n").findIndex((l) => l.includes(text)) + 1;

  it("debugging a plan() level ends exactly where a straight run does, and never pauses in the plan chunk", async () => {
    const TICKS = 120;
    const straight = await makeWorld(run1.level, run1.seed, solution);
    straight.run(TICKS);
    const dbg = await makeWorld(run1.level, run1.seed, solution);
    const bps = [lineOf("local s = mySlot(x)"), lineOf("if s.x == x then return s end"), lineOf("broadcast(\"f\", frame)")];
    expect(bps.every((l) => l > 0)).toBe(true);
    const stats = debugRun(dbg, TICKS, { maxPauses: 1500, seed: 21, breakpoints: bps });
    expect(stats.pauses).toBeGreaterThan(500);
    const solutionLines = solution.split("\n").length;
    for (const l of stats.lines) expect(l).toBeLessThanOrEqual(solutionLines);
    expect(fingerprint(dbg)).toEqual(fingerprint(straight));
    expect(dbg.goalState()).toEqual(straight.goalState());
  });

  it("restoring a checkpoint restores goal progress (keyframes) and energy stats exactly", async () => {
    const w = await makeWorld(run2.level, run2.seed, solution);
    const marks = new Map<number, { goal: unknown; stats: unknown; hash: number }>();
    const cps = new Map<number, ReturnType<World["checkpoint"]>>();
    for (let t = 0; t <= 300 && !w.outcome; t++) {
      if (t % 30 === 0) cps.set(t, w.checkpoint());
      marks.set(w.tick, { goal: w.goalState(), stats: w.snapshot().stats, hash: w.hashState() });
      w.step();
    }
    const end = w.tick;
    const last = w.goalState();
    expect(last.checkpoint).toBeGreaterThanOrEqual(2); // several keyframes reached on the way
    for (const T of [37, 150, 3, 260, 91].filter((t) => t < end)) {
      w.restore(cps.get(Math.floor(T / 30) * 30)!);
      while (w.tick < T) w.step();
      const fresh = await makeWorld(run2.level, run2.seed, solution);
      fresh.run(T);
      expect(w.hashState()).toBe(fresh.hashState());
      expect(w.goalState()).toEqual(fresh.goalState());
      expect(w.snapshot().stats).toEqual(fresh.snapshot().stats);
      expect({ goal: w.goalState(), stats: w.snapshot().stats, hash: w.hashState() }).toEqual(marks.get(T));
      fresh.dispose();
    }
  });
});
