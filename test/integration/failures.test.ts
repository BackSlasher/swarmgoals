// Level-caused failures (LevelConfig.failures, per test case) and neighbors()
// listing only live robots. A failure happens at the start of its tick: the
// victims vanish (no wreck, no cell, no radio), the run goes on, and the
// snapshot, the inspector and the state hash say what happened.

import { describe, expect, it } from "vitest";
import { LevelError, normalizeLevel } from "../../src/engine/level";
import { applyTestCase } from "../../src/engine/testcase";
import type { FailureConfig, LevelConfig } from "../../src/engine/types";
import { World } from "../../src/engine/world";
import { createJsRuntime } from "../../src/worker/jsRuntime";

function level(failures?: FailureConfig[], extra: Partial<LevelConfig> = {}): LevelConfig {
  return {
    width: 8,
    height: 6,
    droneCount: 4,
    spawn: { mode: "fixed", cells: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 }] },
    comm: { range: 3, latency: 1 },
    moveMode: "4way",
    vm: { instructionBudget: 50_000, budgetMode: "abort", memoryCap: 512 * 1024 },
    maxTicks: 60,
    ...(failures ? { failures } : {}),
    ...extra,
  };
}

const world = (lv: LevelConfig, source: string, seed = 1) => new World({ level: lv, seed, runtime: createJsRuntime(), source, chunkName: "drone" });

// Every drone says its id, lights up (drone 3 stays dark) and logs who it hears.
const SRC = [
  "function step() {",
  '  broadcast("me", id());',
  "  if (id() !== 3) light(255, 255, 255);",
  '  log(neighbors().map((n) => `${n.id}:${n.data.me ?? "-"}`).join(" "));',
  "}",
].join("\n");

const heard = (w: World, id: number, tick: number) => w.inspect(id)!.log.find((l) => l.tick === tick)?.text;

describe("level-caused failures", () => {
  it("a victim vanishes at the start of its tick; the run goes on and nobody hears it again", () => {
    const w = world(level([{ tick: 3, drones: [1], cause: "battery failure" }]), SRC);
    w.run(2);
    expect(heard(w, 0, 2)).toBe("1:1 2:2 3:3");
    expect(w.step()).toBeNull(); // tick 3: drone 1 fails; not a crash
    expect(heard(w, 0, 3)).toBe("2:2 3:3"); // gone already in the tick it fails
    expect(w.inspect(1)!.log.some((l) => l.tick === 3)).toBe(false); // it never ran in tick 3
    const s = w.snapshot();
    expect(s.drones[1]).toMatchObject({ alive: false, lost: { tick: 3, cause: "battery failure" }, x: 2, y: 0 });
    expect(s.drones[0]).not.toHaveProperty("lost");
    expect(s.failures).toEqual([{ tick: 3, drones: [1], cells: [{ x: 2, y: 0 }], cause: "battery failure" }]);
    expect(s.outcome).toBeNull();
    expect(s.crash).toBeNull();
    expect(s.stats.fried).toBe(0);
    expect(s.links).toEqual([0, 2, 0, 3, 2, 3]); // no comm links to the dead
    const ins = w.inspect(1)!;
    expect(ins).toMatchObject({ alive: false, vmState: "dead", lost: { tick: 3, cause: "battery failure" }, lastError: null });
    expect(ins.events.at(-1)).toMatchObject({ tick: 3, kind: "lost", line: null });
    expect(ins.events.at(-1)!.message).toMatch(/^battery failure at tick 3: .*not your code/);
    expect(w.run(10)).toBeNull();
    expect(w.tick).toBe(13);
    w.dispose();
  });

  it("without failures, snapshots carry no failure list", () => {
    const w = world(level(), SRC);
    w.run(2);
    expect(w.snapshot()).not.toHaveProperty("failures");
    w.dispose();
  });

  it("a vanished drone holds no cell: a neighbour may fly into it on the tick it fails", () => {
    const src = ["function step() {", "  if (id() === 0 && pos().x === 1) move(1, 0);", "}"].join("\n");
    // Without the failure, drone 0 flies into drone 1, which stays put: a crash.
    const crash = world(level(), src);
    expect(crash.step()).toMatchObject({ kind: "crash", crashes: [{ reason: "blocked", drones: [0, 1] }] });
    crash.dispose();
    const w = world(level([{ tick: 1, drones: [1] }]), src);
    expect(w.step()).toBeNull();
    expect(w.snapshot().drones.map((d) => [d.x, d.alive])).toEqual([
      [2, true],
      [2, false], // where it was when it vanished
      [3, true],
      [4, true],
    ]);
    expect(w.snapshot().drones[1]!.lost).toEqual({ tick: 1, cause: "failure" });
    w.dispose();
  });

  it("victims by cell take whoever is there then; an empty cell takes nobody", () => {
    const w = world(level([{ tick: 2, cells: [{ x: 3, y: 0 }, { x: 7, y: 5 }] }]), SRC);
    w.run(2);
    expect(w.snapshot().drones.map((d) => d.alive)).toEqual([true, true, false, true]);
    expect(w.snapshot().failures).toEqual([{ tick: 2, drones: [2], cells: [{ x: 3, y: 0 }], cause: "failure" }]);
    w.dispose();
    const none = world(level([{ tick: 2, cells: [{ x: 7, y: 5 }] }]), SRC);
    none.run(3);
    expect(none.snapshot().failures).toEqual([]);
    none.dispose();
  });

  it("n random lit drones: never a dark one, the same pick on every run of a seed", () => {
    const pick = (seed: number) => {
      const w = world(level([{ tick: 2, randomLit: 2 }]), SRC, seed);
      w.run(3);
      const ids = w.snapshot().failures![0]!.drones;
      w.dispose();
      return ids;
    };
    const seen = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const ids = pick(seed);
      expect(ids.length).toBe(2);
      expect(ids).not.toContain(3); // drone 3 is dark
      expect(pick(seed)).toEqual(ids);
      seen.add(ids.join(","));
    }
    expect(seen.size).toBe(3); // every pair of the three lit drones comes up
    // Asked for more than are lit: all of the lit ones. On tick 1 nobody is lit yet.
    const w = world(level([{ tick: 2, randomLit: 9 }, { tick: 1, randomLit: 1 }]), SRC);
    w.run(2);
    expect(w.snapshot().failures).toEqual([{ tick: 2, drones: [0, 1, 2], cells: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }], cause: "failure" }]);
    w.dispose();
  });

  it("a delay after a checkpoint: counted from the tick the checkpoint is reached; never if it isn't", () => {
    // Keyframe 1: everyone in row 0; keyframe 2 (never met): row 5. Held 2 ticks, so checkpoint 1 is tick 2.
    const goal = {
      predicate: {
        type: "sequence" as const,
        keyframes: [{ predicate: { type: "inZone" as const, zone: { x: 0, y: 0, w: 8, h: 1 } } }, { predicate: { type: "inZone" as const, zone: { x: 0, y: 5, w: 8, h: 1 } } }],
      },
      holdTicks: 2,
    };
    const w = world(level([{ afterCheckpoint: 1, delay: 3, drones: [0] }, { afterCheckpoint: 2, delay: 1, drones: [2] }], { goal }), SRC);
    w.run(4);
    expect(w.snapshot().goal.checkpointTicks).toEqual([2]);
    expect(w.snapshot().drones[0]!.alive).toBe(true);
    w.step(); // tick 5 = 2 + 3
    expect(w.snapshot().drones[0]!.lost).toEqual({ tick: 5, cause: "failure" });
    w.run(20);
    expect(w.snapshot().drones[2]!.alive).toBe(true);
    w.dispose();
  });

  it("goal predicates ignore the lost: the rest still make the picture", () => {
    const goal = { predicate: { type: "inZone" as const, zone: { x: 0, y: 0, w: 3, h: 1 } }, holdTicks: 1 };
    // Drones 2 and 3 are outside the zone; when they fail, the zone holds every live drone.
    const w = world(level([{ tick: 4, drones: [3, 2] }], { goal }), SRC);
    expect(w.run(3)).toBeNull();
    expect(w.step()).toEqual({ kind: "goal", tick: 4 });
    expect(w.snapshot().failures![0]!.drones).toEqual([2, 3]); // ascending
    w.dispose();
  });

  it("a drone can be lost before it boots: it never runs, and it is not 'booting'", () => {
    const w = world(level([{ tick: 3, drones: [2] }], { boot: [1, 1, 6, 1] }), SRC);
    w.run(8);
    const ins = w.inspect(2)!;
    expect(ins.log).toEqual([]);
    expect(ins).toMatchObject({ alive: false, lost: { tick: 3, cause: "failure" }, bootTick: 6, booting: true });
    expect(w.snapshot().drones[2]).not.toHaveProperty("booting");
    w.dispose();
  });

  it("deterministic: identical hashes on reruns; a lost drone hashes differently from a live one", () => {
    const lv = level([{ tick: 3, randomLit: 1 }]);
    const a = world(lv, SRC);
    const b = world(lv, SRC);
    a.run(6);
    b.run(6);
    expect(a.hashState()).toBe(b.hashState());
    const c = world(level(), SRC);
    c.run(6);
    expect(c.hashState()).not.toBe(a.hashState());
    for (const w of [a, b, c]) w.dispose();
  });

  it("rewind: restoring a checkpoint from before the failure and re-simulating gives the same state", () => {
    const lv = level([{ tick: 5, randomLit: 2, cause: "rotor fault" }]);
    const straight = world(lv, SRC);
    straight.run(9);
    const w = world(lv, SRC);
    w.run(3);
    const cp = w.checkpoint()!;
    w.run(6);
    expect(w.hashState()).toBe(straight.hashState());
    w.restore(cp);
    expect(w.snapshot().failures).toEqual([]);
    expect(w.snapshot().drones.every((d) => d.alive)).toBe(true);
    w.run(6);
    expect(w.hashState()).toBe(straight.hashState());
    expect(w.snapshot().failures).toEqual(straight.snapshot().failures);
    expect(w.snapshot().drones).toEqual(straight.snapshot().drones);
    straight.dispose();
    w.dispose();
  });

  it("the debugger doesn't follow a drone into the tick it fails in", () => {
    const w = new World({ level: level([{ tick: 2, drones: [0] }]), seed: 1, runtime: createJsRuntime(), source: SRC, chunkName: "drone", deferSetup: true });
    w.runSetup();
    w.step(); // tick 1
    // Step into drone 0's next tick: it fails at the start of tick 2, so the first drone that runs is picked.
    const r = w.resume("into", 0);
    expect(r).toMatchObject({ kind: "paused", pause: { tick: 2, droneId: 1 } });
    w.dispose();
  });

  it("per test: failures replace the level's", () => {
    const base = level([{ tick: 3, drones: [0] }]);
    expect(applyTestCase(base, { name: "Test 1" }).level.failures).toEqual([{ tick: 3, drones: [0] }]);
    expect(applyTestCase(base, { name: "Test 2", failures: [{ tick: 4, cells: [{ x: 1, y: 0 }] }] }).level.failures).toEqual([{ tick: 4, cells: [{ x: 1, y: 0 }] }]);
  });

  it("validation: one when, one who, real ids and cells, a short cause", () => {
    const bad = (f: unknown, extra: Partial<LevelConfig> = {}) => () => normalizeLevel(level([f as FailureConfig], extra));
    expect(bad({ drones: [0] })).toThrow(/exactly one of tick or afterCheckpoint/);
    expect(bad({ tick: 2, afterCheckpoint: 1, delay: 1, drones: [0] })).toThrow(/exactly one of tick or afterCheckpoint/);
    expect(bad({ tick: 0, drones: [0] })).toThrow(/tick must be an integer tick >= 1/);
    expect(bad({ afterCheckpoint: 1, delay: 2, drones: [0] })).toThrow(/afterCheckpoint must name a checkpoint of the goal, 1-0/);
    const goal = { predicate: { type: "connected" as const }, holdTicks: 1 };
    expect(bad({ afterCheckpoint: 1, drones: [0] }, { goal })).toThrow(/delay must be an integer >= 1/);
    expect(bad({ afterCheckpoint: 2, delay: 1, drones: [0] }, { goal })).toThrow(/1-1/);
    expect(bad({ tick: 2, delay: 1, drones: [0] })).toThrow(/delay only goes with afterCheckpoint/);
    expect(bad({ tick: 2 })).toThrow(/exactly one of drones, cells or randomLit/);
    expect(bad({ tick: 2, drones: [0], randomLit: 1 })).toThrow(/exactly one of drones, cells or randomLit/);
    expect(bad({ tick: 2, drones: [4] })).toThrow(/4 is not a drone id \(0-3\)/);
    expect(bad({ tick: 2, cells: [{ x: 8, y: 0 }] })).toThrow(/\(8, 0\) is off the map/);
    expect(bad({ tick: 2, randomLit: 0 })).toThrow(/randomLit must be a positive integer/);
    expect(bad({ tick: 2, drones: [0], cause: "x".repeat(61) })).toThrow(/cause must be a short text/);
    expect(bad({ tick: 2, drones: [0], when: 3 })).toThrow(/unknown field "when"/);
    expect(bad({ tick: 2 })).toThrow(LevelError);
    expect(bad({ tick: 2, drones: [0] })).not.toThrow();
  });
});

describe("neighbors() lists only live robots", () => {
  it("a fried drone (onError \"fry\") is no longer listed, and says nothing", () => {
    const src = ["function step() {", '  broadcast("me", id());', "  if (id() === 1) Math.max(1, plan().nope);", '  log(neighbors().map((n) => n.id).join(" "));', "}"].join("\n");
    const w = world(level(undefined, { onError: "fry", plan: {} }), src);
    w.run(2);
    expect(w.snapshot().drones[1]!.alive).toBe(false);
    expect(w.snapshot().drones[1]).not.toHaveProperty("lost"); // fried by its own code, not by the level
    expect(heard(w, 0, 1)).toBe("1 2 3");
    expect(heard(w, 0, 2)).toBe("2 3");
    w.dispose();
  });
});

describe("validation of the test-case field", () => {
  it("a level's tests may each carry failures", async () => {
    const { validateLevelFile } = await import("../../src/levels/schema");
    const { levelById } = await import("../../src/levels/index");
    const good = JSON.parse(JSON.stringify(levelById("first-light")!));
    expect(() => validateLevelFile({ ...good, tests: [{ name: "Test 1", failures: {} }] }, "x.json")).toThrow(/failures must be an array/);
    expect(() => validateLevelFile({ ...good, tests: [{ name: "Test 1", failures: [{ tick: 2, drones: [99] }] }] }, "x.json")).toThrow(/x\.json: Test 1: failures\[0\]\.drones: 99 is not a drone id/);
    expect(() => validateLevelFile({ ...good, tests: [{ name: "Test 1", failures: [{ tick: 2, drones: [1] }] }] }, "x.json")).not.toThrow();
    // Victims by id are checked against the test's own drone count (a test may change it).
    const fewer = { name: "Test 1", droneCount: 3, spawn: { mode: "fixed", cells: [{ x: 4, y: 0 }, { x: 5, y: 0 }, { x: 6, y: 0 }] } };
    const { planIndex: _p, ...noIndex } = good;
    expect(() => validateLevelFile({ ...noIndex, config: { ...good.config, failures: [{ tick: 2, drones: [5] }] }, tests: [fewer] }, "x.json")).toThrow(/x\.json: Test 1: failures\[0\]\.drones: 5 is not a drone id \(0-2\)/);
    expect(() => validateLevelFile({ ...noIndex, tests: [{ ...fewer, failures: [{ tick: 2, drones: [2] }] }] }, "x.json")).not.toThrow();
  });
});
