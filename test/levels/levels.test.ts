// Act 1 levels on the JS runtime: reference solutions pass on every test
// case, starters do not, naive solutions fail where intended, and verification
// is deterministic.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { keyframesOf } from "../../src/engine/goals";
import { commConnected, normalizeLevel, placeSpawns } from "../../src/engine/level";
import { Xoshiro128ss } from "../../src/engine/prng";
import { applyTestCase, type TestCase } from "../../src/engine/testcase";
import type { GoalPredicate, PictureCell } from "../../src/engine/types";
import { LEVELS, levelById, type Level } from "../../src/levels/index";
import { validateLevelFile } from "../../src/levels/schema";
import { limitsLine } from "../../src/ui/levelpanel";
import { verifySolution } from "../../src/verify/verify";
import { createJsRuntime } from "../../src/worker/jsRuntime";

const read = (rel: string) => readFileSync(new URL(`../../src/levels/${rel}`, import.meta.url), "utf8");
const solution = (name: string) => read(`solutions/${name}.js`);
const solutionFor = (l: Level) => solution(l.starter.replace(/\.js$/, ""));

const verify = (l: Level, source: string) => verifySolution({ level: l.config, source, tests: l.tests, runtime: createJsRuntime() });
const spawnCells = (l: Level, t: TestCase) => {
  const run = applyTestCase(l.config, t);
  return placeSpawns(normalizeLevel(run.level), Xoshiro128ss.fromSeed(run.seed));
};

describe("level registry", () => {
  it("every level says how to proceed: at least two nudges, gentlest first", () => {
    for (const l of LEVELS) {
      expect(l.nudges?.length ?? 0, l.id).toBeGreaterThanOrEqual(2);
      for (const n of l.nudges!) expect(n.split("`").length % 2, `${l.id}: unbalanced backticks in "${n}"`).toBe(1);
    }
  });

  it("loads Act 1 and then Act 2 in order, all marked as drafts, with plan data and no per-level view", () => {
    expect(LEVELS.map((l) => l.id)).toEqual(["first-light", "crossing-paths", "out-of-the-van", "head-count", "count-off", "on-the-beat", "right-of-way", "dibs", "centre-stage", "wake-up-call", "the-show-must-go-on", "musical-chairs", "encore", "night-shift", "pick-and-place"]);
    expect(LEVELS.map((l) => `${l.act}-${l.order}`).slice(-2)).toEqual(["2-1", "2-2"]);
    for (const l of LEVELS) {
      expect(l.meta.draft, l.id).toBe(true);
      expect(l.config).not.toHaveProperty("view");
      expect(l.config.plan).toBeDefined();
      expect(l.tests.map((t) => t.name)).toEqual(l.tests.map((_, i) => `Test ${i + 1}`));
      expect(l.starterCode.length).toBeGreaterThan(0);
    }
  });

  it("Act 1 launch pads are row 0, the near edge (y grows forward), in every test; Musical chairs' and Encore's staging areas are rows 0 to 2", () => {
    // Right of way and Merge (id dibs) are the exceptions: the wind left the drones over the water, and row 0 is where they land.
    for (const l of LEVELS.filter((x) => x.act === 1 && x.id !== "right-of-way" && x.id !== "dibs")) {
      for (const t of l.tests) {
        const s = applyTestCase(l.config, t).level.spawn;
        const lo = s.mode === "fixed" ? s.cells.map((c) => c.y) : s.zones.map((z) => z.y);
        const hi = s.mode === "fixed" ? s.cells.map((c) => c.y) : s.zones.map((z) => z.y + z.h - 1);
        expect(Math.min(...lo), `${l.id} ${t.name}`).toBe(0);
        expect(Math.max(...hi), `${l.id} ${t.name}`).toBeLessThanOrEqual(l.id === "musical-chairs" || l.id === "encore" ? 2 : 0);
      }
    }
  });

  it("randomness arrives gradually: one fixed test early on, then shuffled pads", () => {
    expect(levelById("first-light")!.tests).toEqual([{ name: "Test 1" }]);
    expect(levelById("crossing-paths")!.tests).toEqual([{ name: "Test 1" }]);
    const beat = levelById("on-the-beat")!;
    expect(beat.tests.length).toBeGreaterThanOrEqual(3);
    expect(beat.tests.length).toBeLessThanOrEqual(5);
    expect(beat.tests.slice(1).every((t) => t.spawn?.mode === "fixed" && t.label)).toBe(true);
    // every test is a different pad order of the same cells
    const orders = beat.tests.map((t) => {
      const s = applyTestCase(beat.config, t).level.spawn;
      return s.mode === "fixed" ? s.cells.map((c) => c.x).join(",") : "";
    });
    expect(new Set(orders).size).toBe(beat.tests.length);
    expect(new Set(orders.map((o) => o.split(",").sort().join(","))).size).toBe(1);
    expect(beat.briefing).toMatch(/pad order changes between tests/);
    // Out of the van announces the shuffled pad: Test 1 in id order, the rest shuffled cells of the same pad.
    const van = levelById("out-of-the-van")!;
    expect(van.tests[0]).toEqual({ name: "Test 1", label: "in id order" });
    const vanOrders = van.tests.map((t) => {
      const s = applyTestCase(van.config, t).level.spawn;
      return s.mode === "fixed" ? s.cells.map((c) => c.x).join(",") : "";
    });
    expect(new Set(vanOrders).size).toBe(van.tests.length);
    expect(new Set(vanOrders.map((o) => o.split(",").sort().join(","))).size).toBe(1);
    expect(van.briefing).toMatch(/pad order is different/);
  });

  it("plan data agrees with the goal pictures", () => {
    const cellsOf = (p: GoalPredicate): PictureCell[] => (p.type === "picture" ? p.cells : []);
    // A colourless cell (no colour) matches a plan row with just x and y.
    const key = (c: { x: number; y: number }, rgb?: number[]) => `${c.x},${c.y}${rgb ? `:${rgb.join(",")}` : ""}`;
    type Slot = { x: number; y: number; r?: number; g?: number; b?: number };
    const slotKeys = (slots: Slot[]) =>
      slots.filter((s) => s.r === undefined || s.r || s.g || s.b).map((s) => key(s, s.r === undefined ? undefined : [s.r, s.g!, s.b!])).sort();
    for (const id of ["first-light", "crossing-paths", "out-of-the-van", "head-count", "count-off", "musical-chairs"]) {
      const l = levelById(id)!;
      const goal = cellsOf(l.config.goal!.predicate).map((c) => key(c, c.color)).sort();
      expect(slotKeys(l.config.plan as unknown as Slot[]), id).toEqual(goal);
      expect((l.config.plan as unknown[]).length).toBe(l.config.droneCount);
    }
    for (const id of ["on-the-beat", "wake-up-call"]) {
      const beat = levelById(id)!;
      const frames = (beat.config.plan as unknown as { frames: Slot[][] }).frames;
      const kfs = keyframesOf(beat.config.goal!);
      expect(frames.length, id).toBe(kfs.length);
      kfs.forEach((k, i) => expect(slotKeys(frames[i]!), id).toEqual(cellsOf(k.predicate).map((c) => key(c, c.color)).sort()));
      // one slot per pad column, in every frame
      for (const f of frames) expect(f.map((s) => s.x), id).toEqual(Array.from({ length: beat.config.droneCount }, (_, i) => i + 2));
    }
  });

  it("Crossing paths assigns every pixel to the drone whose plan entry it is (binding)", () => {
    const l = levelById("crossing-paths")!;
    const cells = (l.config.goal!.predicate as Extract<GoalPredicate, { type: "picture" }>).cells;
    const plan = l.config.plan as unknown as { x: number; y: number }[];
    expect(cells.map((c) => c.drone)).toEqual(plan.map((_, i) => i)); // ids and plan rows both count from 0
    cells.forEach((c) => expect({ x: c.x, y: c.y }).toEqual({ x: plan[c.drone!]!.x, y: plan[c.drone!]!.y }));
    expect(l.hints!.join(" ")).not.toMatch(/any drone may fill/i);
  });

  it("Crossing paths is colourless: no cell colours, plan rows are just x and y, no light() in the starter", () => {
    const l = levelById("crossing-paths")!;
    const cells = (l.config.goal!.predicate as Extract<GoalPredicate, { type: "picture" }>).cells;
    expect(cells.every((c) => c.color === undefined)).toBe(true);
    for (const row of l.config.plan as unknown as object[]) expect(Object.keys(row).sort()).toEqual(["x", "y"]);
    expect(l.starterCode).not.toMatch(/light\(|\br=/);
    expect([l.goal, ...(l.hints ?? []), ...(l.nudges ?? [])].join(" ")).not.toMatch(/colou?r/i);
  });

  it("planIndex \"id\" marks the levels where plan()[id()] is each drone's own row", () => {
    expect(LEVELS.filter((l) => l.planIndex === "id").map((l) => l.id)).toEqual(["first-light", "crossing-paths", "dibs", "night-shift"]);
  });

  it("validation names the file and the problem", () => {
    const good = JSON.parse(JSON.stringify(levelById("first-light")!));
    expect(() => validateLevelFile({ ...good, id: "Bad Id" }, "x.json")).toThrow(/x\.json: id/);
    expect(() => validateLevelFile({ ...good, tests: [] }, "x.json")).toThrow(/tests must be a non-empty array/);
    expect(() => validateLevelFile({ ...good, tests: [{ name: "Test 1" }, { name: "Test 1" }] }, "x.json")).toThrow(/"Test 1" is used twice/);
    expect(() => validateLevelFile({ ...good, tests: [{ name: "" }] }, "x.json")).toThrow(/tests\[0\]\.name/);
    expect(() => validateLevelFile({ ...good, tests: [{ name: "T", seed: -1 }] }, "x.json")).toThrow(/seed must be a uint32/);
    expect(() => validateLevelFile({ ...good, tests: [{ name: "T", sede: 1 }] }, "x.json")).toThrow(/unknown field "sede"/);
    const offMap = { mode: "fixed", cells: Array.from({ length: 8 }, (_, i) => ({ x: i + 20, y: 0 })) };
    expect(() => validateLevelFile({ ...good, tests: [{ name: "Test 1" }, { name: "Test 2", spawn: offMap }] }, "x.json")).toThrow(/x\.json: Test 2: spawn \(20, 0\) is off the map/);
    const tooFew = { mode: "fixed", cells: [{ x: 1, y: 0 }] };
    expect(() => validateLevelFile({ ...good, tests: [{ name: "Test 1", spawn: tooFew }] }, "x.json")).toThrow(/Test 1: fixed spawn lists 1 cells for 8 drones/);
    expect(() => validateLevelFile({ ...good, meta: {} }, "x.json")).toThrow(/meta\.draft/);
    expect(() => validateLevelFile({ ...good, planIndex: "pad" }, "x.json")).toThrow(/planIndex must be "id"/);
    expect(() => validateLevelFile({ ...good, scoreDrones: "yes" }, "x.json")).toThrow(/scoreDrones must be a boolean/);
    expect(() => validateLevelFile({ ...good, planIndex: "id", config: { ...good.config, plan: { a: 1 } } }, "x.json")).toThrow(/one entry per drone/);
    expect(() => validateLevelFile({ ...good, config: { ...good.config, goal: undefined } }, "x.json")).toThrow(/goal is required/);
    expect(() => validateLevelFile({ ...good, config: { ...good.config, droneCount: 9 } }, "x.json")).toThrow(/fixed spawn lists 8 cells for 9 drones/);
    expect(() => validateLevelFile({ ...good, config: { ...good.config, plan: { x: Infinity } } }, "x.json")).toThrow(/finite/);
  });

  it("validates floor decals: a known kind, numbers, no stray fields, on the field", () => {
    const good = JSON.parse(JSON.stringify(levelById("encore")!));
    expect(good.decals).toEqual([{ kind: "dial", x: 8, y: 8, radius: 4 }]);
    expect(() => validateLevelFile(good, "x.json")).not.toThrow();
    expect(() => validateLevelFile({ ...good, decals: undefined }, "x.json")).not.toThrow();
    expect(() => validateLevelFile({ ...good, decals: [] }, "x.json")).not.toThrow();
    const dial = (extra: object) => ({ ...good, decals: [{ kind: "dial", x: 8, y: 8, radius: 4, ...extra }] });
    expect(() => validateLevelFile({ ...good, decals: { kind: "dial" } }, "x.json")).toThrow(/x\.json: decals must be an array/);
    expect(() => validateLevelFile({ ...good, decals: [null] }, "x.json")).toThrow(/decals\[0\] must be an object/);
    expect(() => validateLevelFile(dial({ kind: "clock" }), "x.json")).toThrow(/decals\[0\]\.kind must be one of: dial/);
    expect(() => validateLevelFile(dial({ labels: true }), "x.json")).toThrow(/decals\[0\]: unknown field "labels"/);
    expect(() => validateLevelFile(dial({ x: "8" }), "x.json")).toThrow(/decals\[0\]\.x must be a number/);
    expect(() => validateLevelFile(dial({ radius: Infinity }), "x.json")).toThrow(/radius must be a number/);
    expect(() => validateLevelFile(dial({ radius: 0.5 }), "x.json")).toThrow(/radius must be at least 1/);
    expect(() => validateLevelFile(dial({ radius: 5 }), "x.json")).toThrow(/decals\[0\]: the dial \(radius 5 round \(8, 8\)\) must lie on the 16 x 13 field/);
    expect(() => validateLevelFile(dial({ x: 3 }), "x.json")).toThrow(/must lie on the 16 x 13 field/);
  });

  it("decals are scenery only: the engine's config never carries them", () => {
    const l = levelById("encore")!;
    expect(Object.keys(l.config)).not.toContain("decals");
    for (const other of LEVELS) if (other.id !== "encore") expect(other.decals, other.id).toBeUndefined();
  });

  it("validates each test's own config: drone count, goal and plan overrides", () => {
    const good = JSON.parse(JSON.stringify(levelById("head-count")!));
    const cells = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i, y: 0 }));
    const t2 = (extra: object) => ({ ...good, tests: [{ name: "Test 1" }, { name: "Test 2", ...extra }] });
    // A test with its own drone count and a spawn to match is fine; its goal and plan replace the level's.
    const goal = { predicate: { type: "picture", cells: [{ x: 3, y: 3, color: [9, 9, 9] }] }, holdTicks: 5 };
    expect(() => validateLevelFile(t2({ droneCount: 5, spawn: { mode: "fixed", cells: cells(5) }, goal, plan: { palette: [[9, 9, 9]] } }), "x.json")).not.toThrow();
    expect(() => validateLevelFile(t2({ droneCount: 0 }), "x.json")).toThrow(/tests\[1\]\.droneCount must be a positive integer/);
    expect(() => validateLevelFile(t2({ droneCount: 2.5 }), "x.json")).toThrow(/droneCount must be a positive integer/);
    expect(() => validateLevelFile(t2({ droneCount: 5 }), "x.json")).toThrow(/x\.json: Test 2: fixed spawn lists 8 cells for 5 drones/);
    expect(() => validateLevelFile(t2({ goal: [] }), "x.json")).toThrow(/tests\[1\]\.goal must be a goal object/);
    expect(() => validateLevelFile(t2({ goal: { predicate: { type: "picture", cells: [{ x: 99, y: 0 }] }, holdTicks: 5 } }), "x.json")).toThrow(/x\.json: Test 2: .*\(99, 0\)/);
    expect(() => validateLevelFile(t2({ goal: { predicate: { type: "cluster", size: 3 }, holdTicks: 0 } }), "x.json")).toThrow(/x\.json: Test 2: .*hold/i);
    expect(() => validateLevelFile(t2({ plan: { x: Infinity } }), "x.json")).toThrow(/x\.json: Test 2: .*finite/);
    expect(() => validateLevelFile(t2({ droneCount: 5, spawn: { mode: "fixed", cells: cells(5) }, boot: [1, 1, 1] }), "x.json")).toThrow(/Test 2: boot must list one boot tick per drone \(5\)/);
    // planIndex "id" must hold in every test, not just the level's own config.
    const fl = JSON.parse(JSON.stringify(levelById("first-light")!));
    expect(() => validateLevelFile({ ...fl, tests: [{ name: "Test 1", plan: [{ x: 1, y: 1 }] }] }, "x.json")).toThrow(/Test 1: planIndex "id" needs config\.plan to be an array with one entry per drone/);
  });

  it("scores the biggest swarm when tests differ in size, and the Brief says the range", () => {
    const l = levelById("centre-stage")!;
    const counts = l.tests.map((t) => t.droneCount ?? l.config.droneCount);
    expect(new Set(counts).size).toBeGreaterThan(1);
    expect(verify(l, solutionFor(l)).scores!.drones).toBe(Math.max(...counts));
    expect(limitsLine(l)).toMatch(new RegExp(`^${Math.min(...counts)} to ${Math.max(...counts)} drones \\(it varies by test\\), comm range 2, radios carry 1 broadcast key per tick of at most 3 bytes each, time limit \\d+ ticks`));
  });

  it("the Brief's technical line gives the drone range when tests differ, and radio limits only when a level sets its own", () => {
    expect(limitsLine(levelById("count-off")!)).toBe("12 drones, comm range 2, time limit 150 ticks, 50,000 instructions per tick, 512 KiB memory, 5 tests.");
    const l = levelById("count-off")!;
    const small = { config: { ...l.config, comm: { ...l.config.comm, maxKeys: 1, maxValueBytes: 3 } }, tests: [{ name: "Test 1" }, { name: "Test 2", droneCount: 7 }, { name: "Test 3", droneCount: 13 }] };
    expect(limitsLine(small)).toBe("7 to 13 drones (it varies by test), comm range 2, radios carry 1 broadcast key per tick of at most 3 bytes each, time limit 150 ticks, 50,000 instructions per tick, 512 KiB memory, 3 tests.");
  });
});

describe("Campaign levels on the JS runtime", () => {
  it("every reference solution passes on every test case", () => {
    for (const l of LEVELS) {
      const r = verify(l, solutionFor(l));
      expect(r.tests.filter((s) => !s.passed).map((s) => `${s.name}: ${s.reason}`), l.id).toEqual([]);
      expect(r.passed).toBe(true);
      console.log(`${l.id}: reference scores ${JSON.stringify(r.scores)}`);
    }
  });

  it("reference scores (update deliberately when a level changes)", () => {
    const scores = Object.fromEntries(LEVELS.map((l) => [l.id, verify(l, solutionFor(l)).scores]));
    expect(scores).toEqual({
      "first-light": { codeSize: 92, ticks: 18, drones: 8, energy: 204 },
      "crossing-paths": { codeSize: 125, ticks: 99, drones: 12, energy: 95 },
      "out-of-the-van": { codeSize: 100, ticks: 18, drones: 10, energy: 234 },
      "head-count": { codeSize: 116, ticks: 22, drones: 8, energy: 251 },
      "count-off": { codeSize: 203, ticks: 33, drones: 12, energy: 353 },
      "on-the-beat": { codeSize: 164, ticks: 53, drones: 10, energy: 496 },
      "wake-up-call": { codeSize: 296, ticks: 152, drones: 10, energy: 1430 },
      "the-show-must-go-on": { codeSize: 241, ticks: 63, drones: 11, energy: 493 },
      "right-of-way": { codeSize: 120, ticks: 23, drones: 8, energy: 61 },
      dibs: { codeSize: 251, ticks: 24, drones: 8, energy: 94 },
      "centre-stage": { codeSize: 183, ticks: 22, drones: 13, energy: 299 },
      "musical-chairs": { codeSize: 598, ticks: 56, drones: 12, energy: 645 },
      encore: { codeSize: 398, ticks: 141, drones: 12, energy: 444 },
      "night-shift": { codeSize: 144, ticks: 10, drones: 4, energy: 30 },
      "pick-and-place": { codeSize: 270, ticks: 120, drones: 4, energy: 96 },
    });
  });

  it("no starter code passes", () => {
    for (const l of LEVELS) {
      const r = verify(l, l.starterCode);
      expect(r.passed, l.id).toBe(false);
      expect(r.scores).toBeNull();
    }
    // First light's starter runs out of time with the outer pixels unfilled.
    expect(verify(levelById("first-light")!, levelById("first-light")!.starterCode).tests[0]!.outcome?.kind).toBe("timeout");
    // On the beat's starter shows frame 1 and stops there.
    const beat = verify(levelById("on-the-beat")!, levelById("on-the-beat")!.starterCode).tests[0]!;
    expect(beat).toMatchObject({ checkpoint: 1, checkpoints: 3 });
    expect(beat.reason).toMatch(/time limit .* reached checkpoint 1\/3 at tick \d+/);
  });

  it("Crossing paths: the climb-then-slide solution from level 1 crashes", () => {
    const l = levelById("crossing-paths")!;
    // 1-2's plan is colourless (no r, g, b), so 1-1's code pasted as is fails on reading me.r at once.
    const verbatim = verify(l, solution("first_light"));
    const o = verbatim.tests[0]!.outcome;
    expect(o).toMatchObject({ kind: "crash", tick: 1 });
    expect(o?.kind === "crash" && o.crashes[0]).toMatchObject({ reason: "error", message: "drone:7: `me` has no property `r` (it has: x, y). If it may be missing, write `me.r ?? fallback`" });
    // Without its light() call, it flies out and the two ends meet in the middle.
    const r = verify(l, solution("first_light").replace(/^\s*light\(me\.r, me\.g, me\.b\);\n/m, ""));
    for (const s of r.tests) {
      expect(s.outcome?.kind).toBe("crash");
      expect(s.outcome).toMatchObject({ kind: "crash", tick: 4, crashes: [{ reason: "contest", drones: [9, 10], cells: [{ x: 8, y: 3 }] }] });
      expect(s.reason).toBe("crash at tick 4: drones 9, 10 all moved into (8,3)");
    }
  });

  it("Out of the van: the starter trusts id(), passes Test 1 and crashes on every shuffled pad", () => {
    const l = levelById("out-of-the-van")!;
    const r = verify(l, l.starterCode);
    expect(r.tests[0]!.passed).toBe(true);
    expect(r.tests.slice(1).map((s) => s.outcome?.kind)).toEqual(l.tests.slice(1).map(() => "crash"));
  });

  it("Head count: Out of the van's plan()[x0 - 3] passes only the one-block test", () => {
    const l = levelById("head-count")!;
    const r = verify(l, solution("out_of_the_van"));
    expect(r.tests.map((s) => s.passed)).toEqual(l.tests.map((t) => t.label === "one block"));
    // the pad cells used differ between tests
    const used = l.tests.map((t) => {
      const s = applyTestCase(l.config, t).level.spawn;
      return s.mode === "fixed" ? s.cells.map((c) => c.x).sort((a, b) => a - b).join(",") : "";
    });
    expect(new Set(used).size).toBe(l.tests.length);
  });

  it("Count off: radio range 2, pads never split the line, and Head count's rank crashes", () => {
    const l = levelById("count-off")!;
    expect(l.config.comm.range).toBe(2);
    for (const t of l.tests) {
      const s = applyTestCase(l.config, t).level.spawn;
      const xs = s.mode === "fixed" ? s.cells.map((c) => c.x).sort((a, b) => a - b) : [];
      expect(xs.slice(1).every((x, i) => x - xs[i]! <= 2), t.name).toBe(true);
    }
    const r = verify(l, solution("head_count"));
    expect(r.tests.every((s) => s.outcome?.kind === "crash")).toBe(true);
  });

  it("On the beat: hard-coding slots by id fails on the shuffled tests", () => {
    const l = levelById("on-the-beat")!;
    const r = verify(l, read("decoys/on-the-beat/slots-by-id.js"));
    expect(r.passed).toBe(false);
    expect(r.tests.slice(1).every((s) => !s.passed)).toBe(true);
    expect(r.tests.slice(1).some((s) => s.outcome?.kind === "crash")).toBe(true);
  });

  it("Wake-up call: staggered boots defeat every clock; waiting for the whole swarm passes with room to spare", () => {
    const l = levelById("wake-up-call")!;
    const boots = l.tests.map((t) => t.boot!);
    expect(boots.every((b) => b.length === l.config.droneCount)).toBe(true);
    expect(boots[0]!.every((b) => b === 1)).toBe(true); // Test 1: everyone together
    expect(Math.max(...boots.flat())).toBe(91); // one drone 90 ticks late
    // Frame 1 is low enough that a drone still on the pad is in radio range of its neighbours' slots.
    const frames = (l.config.plan as unknown as { frames: { x: number; y: number }[][] }).frames;
    expect(frames[0]!.every((s) => s.y <= l.config.comm.range)).toBe(true);
    const ref = verify(l, solutionFor(l));
    const worst = Math.max(...ref.tests.map((t) => t.ticks));
    expect(worst).toBeLessThanOrEqual(l.config.maxTicks * 0.75); // at least 25% to spare
    // On the beat's clock wins only when everyone boots together.
    expect(verify(l, read("decoys/wake-up-call/clock-from-on-the-beat.js")).tests.map((t) => t.passed)).toEqual([true, false, false, false, false]);
    // A timer padded for the 90-tick boot would finish, but only long after the licence.
    const padded = read("decoys/wake-up-call/timer-padded-for-late-boot.js");
    expect(verify(l, padded).tests[4]!.outcome?.kind).toBe("timeout");
    const unlimited = verifySolution({ level: { ...l.config, maxTicks: 1000 }, source: padded, tests: [l.tests[4]!], runtime: createJsRuntime() });
    expect(unlimited.passed).toBe(true);
    expect(unlimited.tests[0]!.ticks).toBeGreaterThan(l.config.maxTicks);
  });

  describe("Right of way", () => {
    const l = levelById("right-of-way")!;
    const decoy = (name: string) => read(`decoys/right-of-way/${name}.js`);
    const spawnOf = (t: TestCase) => placeSpawns(normalizeLevel(applyTestCase(l.config, t).level), Xoshiro128ss.fromSeed(applyTestCase(l.config, t).seed));

    it("scatters the drones over the west half, comm-connected, differently in every test, landing on all of row 0", () => {
      expect(l.config.goal).toEqual({ predicate: { type: "inZone", zone: { x: 0, y: 0, w: l.config.width, h: 1 } }, holdTicks: 5 });
      expect(l.config.plan).toEqual({ width: l.config.width, height: l.config.height });
      expect(l.config.spawn).toMatchObject({ mode: "random_in_zone", connected: true });
      expect(l.tests.length).toBe(6);
      const layouts = l.tests.map((t) => {
        const cells = spawnOf(t);
        // West half, above row 1: going east along row 1 always finds a free pier cell.
        for (const c of cells) expect(c.x < l.config.width / 2 && c.y >= 2, `${t.name} (${c.x}, ${c.y})`).toBe(true);
        return cells;
      });
      expect(new Set(layouts.map((c) => JSON.stringify(c))).size).toBe(l.tests.length);
      // At least four tests stack two or more drones in one column.
      const stacked = layouts.filter((cells) => new Set(cells.map((c) => c.x)).size < cells.length);
      expect(stacked.length).toBeGreaterThanOrEqual(4);
    });

    it("the reference (down has right of way, no radio) beats curfew by at least 25% on every test", () => {
      const r = verify(l, solutionFor(l));
      expect(r.tests.map((t) => t.ticks)).toEqual(ROW_TICKS);
      for (const t of r.tests) expect(t.ticks * 1.25, t.name).toBeLessThanOrEqual(l.config.maxTicks);
      expect(solutionFor(l)).not.toMatch(/broadcast/);
    });

    it("the starter (sidestep into any free cell) crashes on at least four tests, Test 1 among them", () => {
      for (const src of [l.starterCode, decoy("crash-down-or-sidestep")]) {
        const r = verify(l, src);
        expect(r.tests.filter((t) => t.outcome?.kind === "crash").length).toBeGreaterThanOrEqual(4);
        expect(r.tests[0]!.outcome?.kind).toBe("crash");
      }
    });

    it("the old Dibs reservation (claim on odd ticks, move on even ones) passes too, more slowly", () => {
      const r = verify(l, TWO_PHASE);
      expect(r.passed).toBe(true);
      expect(r.tests.map((t) => t.ticks)).toEqual(TWO_PHASE_TICKS);
      expect(r.scores!.ticks).toBeGreaterThan(verify(l, solutionFor(l)).scores!.ticks);
    });

    it("taking turns by id fails at every gap: short gaps crash, long ones miss curfew", () => {
      const turns = decoy("turns-by-id");
      expect(turns).toContain("const GAP = 16;");
      for (let gap = 1; gap <= 16; gap++) {
        const r = verify(l, turns.replace("const GAP = 16;", `const GAP = ${gap};`));
        expect(r.passed, `GAP = ${gap}`).toBe(false);
      }
      // Turns are safe given room: with no curfew, GAP = 16 lands everyone, a long way past it.
      const relaxed = { ...l, config: { ...l.config, maxTicks: 1000 } };
      const slow = verify(relaxed, turns);
      expect(slow.passed).toBe(true);
      expect(slow.scores!.ticks).toBeGreaterThan(2 * l.config.maxTicks);
    });
  });

  describe("Merge (id dibs)", () => {
    const l = levelById("dibs")!;
    const decoy = (name: string) => read(`decoys/dibs/${name}.js`);
    const spawnOf = (t: TestCase) => placeSpawns(normalizeLevel(applyTestCase(l.config, t).level), Xoshiro128ss.fromSeed(applyTestCase(l.config, t).seed));
    const relaxed = { ...l, config: { ...l.config, maxTicks: 1000 } };

    it("every drone has its own berth on row 0, plan()[id()], shown by its mascot; scattered over the west half as in Right of way", () => {
      expect(l.config.spawn).toEqual(levelById("right-of-way")!.config.spawn);
      expect(l.tests.length).toBe(6);
      const layouts = l.tests.map((t) => {
        const run = applyTestCase(l.config, t).level;
        const plan = run.plan as unknown as { x: number; y: number }[];
        expect(plan.length, t.name).toBe(run.droneCount);
        expect(plan.every((b) => b.y === 0 && b.x >= 0 && b.x < run.width), t.name).toBe(true);
        expect(new Set(plan.map((b) => b.x)).size, `${t.name}: one berth each`).toBe(plan.length);
        expect(run.goal, t.name).toEqual({ predicate: { type: "picture", cells: plan.map((b, i) => ({ ...b, drone: i })) }, holdTicks: 5 });
        const cells = spawnOf(t);
        for (const c of cells) expect(c.x < run.width / 2 && c.y >= 2, `${t.name} (${c.x}, ${c.y})`).toBe(true);
        // Both lanes are used in every test: some drones go west, some east.
        expect(cells.some((c, i) => plan[i]!.x < c.x), `${t.name}: someone goes west`).toBe(true);
        expect(cells.some((c, i) => plan[i]!.x > c.x), `${t.name}: someone goes east`).toBe(true);
        return JSON.stringify([cells, plan]);
      });
      expect(new Set(layouts).size).toBe(l.tests.length);
      // The level's own config is Test 1's.
      expect(l.config.plan).toEqual(l.tests[0]!.plan);
      expect(l.config.goal).toEqual(l.tests[0]!.goal);
    });

    it("the reference (one-way lanes, give way at the merge, no radio) beats curfew by at least 25% on every test", () => {
      const r = verify(l, solutionFor(l));
      expect(r.tests.map((t) => t.ticks)).toEqual(MERGE_TICKS);
      for (const t of r.tests) expect(t.ticks * 1.25, t.name).toBeLessThanOrEqual(l.config.maxTicks);
      expect(solutionFor(l)).not.toMatch(/broadcast/);
    });

    it("the starter (lanes, no give-way) crashes on Test 1 at tick 3, where a lane drone and one coming down into row 2 take the same cell", () => {
      for (const src of [l.starterCode, decoy("crash-no-give-way")]) {
        const t1 = verify(l, src).tests[0]!;
        expect(t1.outcome?.kind).toBe("crash");
        expect(t1.reason).toBe("crash at tick 3: drones 2, 5 all moved into (4,2)");
      }
    });

    it("giving way while looking west in both lanes crashes in row 2 on most tests", () => {
      const r = verify(l, decoy("crash-give-way-looking-west"));
      expect(r.tests.filter((t) => t.outcome?.kind === "crash").length).toBeGreaterThanOrEqual(4);
      expect(r.tests[0]!.outcome?.kind).toBe("crash");
    });

    it("Right of way's rule crashes on every test; on the lane route it jams instead; its code as is lands on the wrong berths", () => {
      const row = verify(l, decoy("crash-right-of-way"));
      for (const t of row.tests) expect(t.outcome?.kind, t.name).toBe("crash");
      const lanes = verify(relaxed, decoy("right-of-way-in-lanes"));
      expect(lanes.tests.filter((t) => t.outcome?.kind === "timeout").length).toBeGreaterThanOrEqual(4);
      const pasted = verify(l, solution("right_of_way"));
      expect(pasted.passed).toBe(false);
    });

    it("the radio done wrong: claiming and moving on the same tick crashes on Test 1", () => {
      expect(verify(l, decoy("crash-claim-and-go")).tests[0]!.outcome?.kind).toBe("crash");
    });

    it("priority by id instead of by lane, yielding to any lower id near the cell: the swarm locks up, even with no curfew", () => {
      for (const name of ["yield-to-lower-neighbour", "yield-to-lower-neighbour-diagonal", "yield-to-lower-within-two"]) {
        const r = verify(relaxed, decoy(name));
        expect(r.tests.every((t) => t.outcome?.kind !== "crash"), name).toBe(true); // safe...
        expect(r.tests.filter((t) => !t.passed).length, name).toBeGreaterThanOrEqual(name === "yield-to-lower-neighbour-diagonal" ? 4 : 6); // ...but stuck
      }
    });

    it("taking turns by id fails at every gap: short gaps crash, long ones miss curfew", () => {
      const turns = decoy("turns-by-id");
      expect(turns).toContain("const GAP = 30;");
      for (let gap = 1; gap <= 30; gap++) {
        const r = verify(l, turns.replace("const GAP = 30;", `const GAP = ${gap};`));
        expect(r.passed, `GAP = ${gap}`).toBe(false);
      }
      // The decoy's own gap: drone 7 doesn't even set off before curfew.
      expect(verify(l, turns).tests.every((t) => t.outcome?.kind === "timeout")).toBe(true);
    });

    it("accepted alternatives (measured, for the designer): the old Dibs reservation, giving way to anyone beside the cell, predicting a neighbour from plan()[n.id]", () => {
      // The reservation passes, about twice as slow as the lanes; see docs/levels-plan.md, 1-8 Merge.
      for (const [src, ticks] of [[RESERVATION, RESERVATION_TICKS], [LANES_FIRST, LANES_FIRST_TICKS], [PREDICT, PREDICT_TICKS]] as const) {
        const r = verify(l, src);
        expect(r.passed).toBe(true);
        expect(r.tests.map((t) => t.ticks)).toEqual(ticks);
      }
    });
  });

  describe("Centre stage", () => {
    const l = levelById("centre-stage")!;
    const decoy = (name: string) => read(`decoys/centre-stage/${name}.js`);
    type Rgb = { r: number; g: number; b: number };
    const palette = (l.config.plan as unknown as { palette: Rgb[] }).palette;
    // The rule the briefing states: a drone flies forward one more than its place from the nearer end, and shows palette[place].
    const mountain = (xs: number[]) =>
      xs.map((x, i) => {
        const h = Math.min(i, xs.length - 1 - i);
        const c = palette[h]!;
        return { x, y: h + 1, color: [c.r, c.g, c.b] };
      });

    it("varies the drone count per test, side by side on the pad, and each test's mountain follows the rule", () => {
      expect(l.tests.map((t) => t.droneCount)).toEqual([9, 7, 12, 13, 8]);
      expect(l.config.plan).toEqual({ palette }); // a palette only: no pixels, no count
      expect(palette.length).toBe(7); // 13 drones: places 0 to 6
      for (const t of l.tests) {
        const run = applyTestCase(l.config, t).level;
        const cells = placeSpawns(normalizeLevel(run), Xoshiro128ss.fromSeed(1));
        const xs = cells.map((c) => c.x).sort((a, b) => a - b);
        expect(cells.every((c) => c.y === 0), t.name).toBe(true);
        expect(xs[xs.length - 1]! - xs[0]!, t.name).toBe(xs.length - 1); // contiguous
        expect((xs[0]! + xs[xs.length - 1]!) / 2, `${t.name}: centred`).toBeGreaterThanOrEqual(7);
        expect((xs[0]! + xs[xs.length - 1]!) / 2, `${t.name}: centred`).toBeLessThanOrEqual(7.5);
        expect(cells.map((c) => c.x), `${t.name}: shuffled ids`).not.toEqual(xs);
        expect(run.goal, t.name).toEqual({ predicate: { type: "picture", cells: mountain(xs) }, holdTicks: 10 });
      }
      // The level's own config is Test 1's.
      expect(applyTestCase(l.config, l.tests[0]!).level).toEqual({ ...l.config, spawn: l.tests[0]!.spawn });
    });

    it("radios: range 2, one key per tick, 3 bytes per value", () => {
      expect(l.config.comm).toEqual({ range: 2, latency: 1, maxKeys: 1, maxValueBytes: 3 });
    });

    it("the reference (the first rank to arrive, from the nearer end) has at least 25% of the time limit to spare", () => {
      const r = verify(l, solutionFor(l));
      expect(r.tests.map((t) => t.ticks)).toEqual([18, 16, 20, 22, 16]);
      for (const t of r.tests) expect(t.ticks, t.name).toBeLessThanOrEqual(l.config.maxTicks * 0.75);
    });

    it("accepted alternatives: the designer's own solution, packing both counts into one number, and taking turns on the wire", () => {
      // The designer's solution as first written (with the null fix): the same ticks as the reference.
      const designer = verify(l, DESIGNER);
      expect(designer.passed).toBe(true);
      expect(designer.tests.map((t) => t.ticks)).toEqual([18, 16, 20, 22, 16]);
      // The level's first reference: both counts packed into one number, (l + 1) * 16 + (r + 1). Dropped as the
      // lesson ("too C-ish": encoding chores aren't swarm behaviour), but it fits the radio and must keep passing.
      const packed = verify(l, PACKED);
      expect(packed.passed).toBe(true);
      expect(packed.tests.map((t) => t.ticks)).toEqual([19, 17, 22, 23, 18]);
      // l on odd ticks, r on even ticks: one key each tick, more ticks.
      const alt = verify(l, ALTERNATE_TICKS);
      expect(alt.passed).toBe(true);
      expect(alt.scores!.ticks).toBe(35);
      // Packed, and hearing the drone two cells away too.
      const fast = verify(l, TWO_CELLS);
      expect(fast.passed).toBe(true);
      expect(fast.scores!.ticks).toBe(20);
    });

    it("a second key, an array, or null is refused by the radio, and the run ends naming the limit", () => {
      const two = verify(l, decoy("crash-two-keys"));
      for (const t of two.tests) {
        expect(t.outcome?.kind, t.name).toBe("crash");
        expect(t.reason, t.name).toMatch(/this level's radios carry 1 key per tick, and `l` was already sent, so `r` can't go too/);
      }
      const pair = verify(l, decoy("crash-pair-in-one-key"));
      for (const t of pair.tests) {
        expect(t.outcome).toMatchObject({ kind: "crash", tick: 1 });
        expect(t.reason, t.name).toMatch(/broadcast value too large: `lr` is \[null,null\], 11 bytes as JSON, but this level's radios carry at most 3 bytes per value: a whole number up to 999/);
      }
      // The designer's first try: saying a rank before it is known.
      const nul = verify(l, decoy("crash-broadcast-null"));
      for (const t of nul.tests) {
        expect(t.outcome).toMatchObject({ kind: "crash", tick: 1 });
        expect(t.reason, t.name).toMatch(/broadcast value too large: `rank` is null, 4 bytes as JSON, but this level's radios carry at most 3 bytes per value/);
      }
    });

    it("the starter counts from the left only: a ramp, and the 8th drone from the left runs out of colours", () => {
      const r = verify(l, l.starterCode);
      // Seven drones: a ramp with the right half wrong. Eight or more: rank 7 at tick 8.
      expect(r.tests.map((t) => t.outcome?.kind)).toEqual(l.tests.map((t) => (t.droneCount! >= 8 ? "crash" : "timeout")));
      for (const t of r.tests.filter((t) => t.outcome?.kind === "crash")) {
        expect(t.outcome, t.name).toMatchObject({ kind: "crash", tick: 8 });
        expect(t.reason, t.name).toMatch(/index 7 is past the end of `PALETTE` \(length 7\)/);
      }
      // Finding both ends but still counting from the left only: the same ramp, from 0 at both ends.
      expect(verify(l, decoy("left-count-only")).tests.map((t) => t.outcome?.kind)).toEqual(["crash", "timeout", "crash", "crash", "timeout"]);
    });

    it("assuming Test 1's count passes Test 1 only; the other naive answers never finish", () => {
      expect(verify(l, decoy("left-count-assumes-nine")).tests.map((t) => t.passed)).toEqual([true, false, false, false, false]);
      for (const src of [decoy("any-left-neighbour"), decoy("wait-for-both-sides")]) {
        const r = verify(l, src);
        expect(r.tests.map((t) => t.outcome?.kind)).toEqual(l.tests.map(() => "timeout"));
      }
      // Waiting for both sides: only the two ends ever leave.
      expect(verify(l, decoy("wait-for-both-sides")).tests.every((t) => t.moves === 2)).toBe(true);
    });
  });

  describe("The show must go on", () => {
    const l = levelById("the-show-must-go-on")!;
    const decoy = (name: string) => read(`decoys/the-show-must-go-on/${name}.js`);
    type Slot = { x: number; y: number; r: number; g: number; b: number };
    const chain = (l.config.plan as unknown as { chain: Slot[] }).chain;

    it("eleven drones for eight pixels: the chain is three dark bays on the pad, then the arch, three photographs of it", () => {
      expect(l.config.droneCount).toBe(11);
      expect(chain.length).toBe(11);
      expect(chain.slice(0, 3)).toEqual([2, 3, 4].map((x) => ({ x, y: 0, r: 0, g: 0, b: 0 })));
      // slot k is above pad column k + 2, and neighbouring slots are within radio range
      expect(chain.map((c) => c.x)).toEqual(Array.from({ length: 11 }, (_, k) => k + 2));
      for (let k = 1; k < chain.length; k++) expect(Math.max(Math.abs(chain[k]!.x - chain[k - 1]!.x), Math.abs(chain[k]!.y - chain[k - 1]!.y))).toBeLessThanOrEqual(l.config.comm.range);
      const kfs = keyframesOf(l.config.goal!);
      expect(kfs.map((k) => k.label)).toEqual(["First photograph", "Second photograph", "Third photograph"]);
      for (const k of kfs) {
        const cells = (k.predicate as Extract<GoalPredicate, { type: "picture" }>).cells;
        expect(cells.map((c) => ({ x: c.x, y: c.y, r: c.color![0], g: c.color![1], b: c.color![2] }))).toEqual(chain.slice(3));
      }
    });

    it("every test shuffles the pad, takes one drone after the first photograph and two after the second", () => {
      const pads = l.tests.map((t) => {
        const s = applyTestCase(l.config, t).level.spawn;
        return s.mode === "fixed" ? s.cells.map((c) => `${c.x},${c.y}`).join(" ") : "";
      });
      expect(new Set(pads).size).toBe(l.tests.length);
      for (const t of l.tests) {
        const f = applyTestCase(l.config, t).level.failures!;
        expect(f.map((x) => [x.afterCheckpoint, x.delay]), t.name).toEqual([[1, 3], [2, 3]]);
        expect(f.map((x) => x.cells?.length ?? x.randomLit), t.name).toEqual([1, 2]);
      }
      // the failures come before the next photograph could be taken (delay < hold)
      expect(3).toBeLessThan(l.config.goal!.holdTicks);
    });

    it("the reference closes ranks with room to spare; ignoring the failures never gets the second photograph", () => {
      const r = verify(l, solutionFor(l));
      for (const t of r.tests) {
        expect(t.lost, t.name).toBe(3);
        expect(t.ticks, t.name).toBeLessThanOrEqual(l.config.maxTicks * 0.6);
      }
      for (const src of [l.starterCode, decoy("ignore-failures")]) {
        const s = verify(l, src);
        for (const t of s.tests) expect(t, t.name).toMatchObject({ checkpoint: 1, outcome: { kind: "timeout" } });
      }
    });

    it("the naive repairs crash on every test", () => {
      for (const name of ["crash-fill-from-both-sides", "crash-judge-by-position", "crash-listen-before-anyone-speaks"]) {
        expect(verify(l, decoy(name)).tests.map((t) => t.outcome?.kind), name).toEqual(l.tests.map(() => "crash"));
      }
      // filling from both sides: in the first test, the hole's two neighbours meet in it
      const both = verify(l, decoy("crash-fill-from-both-sides")).tests[0]!.outcome;
      expect(both?.kind === "crash" && both.crashes[0]!.reason).toBe("contest");
    });

    it("the chain holds whoever fails and whenever: 60 more failure patterns, spares included, never crash", () => {
      const ids = (seed: number) => {
        const rng = Xoshiro128ss.fromSeed(seed);
        const a = Array.from({ length: 11 }, (_, i) => i);
        for (let i = a.length - 1; i > 0; i--) {
          const j = rng.nextInt(i + 1);
          [a[i], a[j]] = [a[j]!, a[i]!];
        }
        return a;
      };
      const tests: TestCase[] = Array.from({ length: 60 }, (_, k) => {
        const pad = ids(1000 + k).map((i) => ({ x: i + 2, y: 0 }));
        const who = ids(2000 + k);
        const failures = k % 2 ? [{ afterCheckpoint: 1, delay: 1 + (k % 7), drones: [who[0]!] }, { afterCheckpoint: 2, delay: 1 + (k % 5), drones: [who[1]!, who[2]!] }] : [{ afterCheckpoint: 1, delay: 3, randomLit: 1 }, { afterCheckpoint: 2, delay: 3, randomLit: 2 }];
        return { name: `S${k}`, seed: k + 1, spawn: { mode: "fixed" as const, cells: pad }, failures };
      });
      const r = verifySolution({ level: l.config, source: solutionFor(l), tests, runtime: createJsRuntime() });
      expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
    });
  });

  it("Musical chairs: Encore's old heap in the staging area, comm-connected in every test, and Head count's rank crashes in every test", () => {
    const l = levelById("musical-chairs")!;
    expect(l.config.comm.range).toBe(3);
    const layouts = l.tests.map((t) => spawnCells(l, t));
    for (const [i, cells] of layouts.entries()) {
      expect(commConnected(cells, 3), l.tests[i]!.name).toBe(true);
      for (const c of cells) expect(c.x >= 2 && c.x <= 13 && c.y >= 0 && c.y <= 2, `${l.tests[i]!.name} (${c.x},${c.y})`).toBe(true);
    }
    expect(new Set(layouts.map((cs) => JSON.stringify(cs))).size).toBe(l.tests.length);
    // "two clumps joined by one drone": removing the joiner splits the swarm
    const clumps = layouts[l.tests.findIndex((t) => t.label === "two clumps joined by one drone")]!;
    expect(clumps.some((_, i) => !commConnected(clumps.filter((__, j) => j !== i), 3))).toBe(true);
    // the plan is the picture in no useful order: not sorted by x or by y
    const plan = l.config.plan as unknown as { x: number; y: number }[];
    expect(plan.map((p) => p.x)).not.toEqual(plan.map((p) => p.x).sort((a, b) => a - b));
    expect(plan.map((p) => p.y)).not.toEqual(plan.map((p) => p.y).sort((a, b) => a - b));
    const r = verify(l, read("decoys/musical-chairs/crash-count-the-crowd.js"));
    expect(r.tests.map((s) => s.outcome?.kind)).toEqual(l.tests.map(() => "crash"));
  });

  it("Musical chairs: flying straight at the pixel, or following route() told to avoid nothing, gets stuck behind parked drones; route() round the filled pixels is fast", () => {
    const l = levelById("musical-chairs")!;
    const straight = verify(l, read("decoys/musical-chairs/straight-at-the-pixel.js"));
    expect(straight.tests.filter((t) => t.outcome?.kind === "timeout").length).toBeGreaterThanOrEqual(4);
    const nothing = verify(l, read("decoys/musical-chairs/route-avoid-nothing.js"));
    expect(nothing.tests.map((t) => (t.passed ? "ok" : t.outcome?.kind))).toEqual(["ok", "timeout", "ok", "ok", "timeout", "ok"]);
    const ref = verify(l, solutionFor(l));
    expect(ref.tests.map((t) => t.ticks)).toEqual([46, 56, 31, 35, 32, 36]);
  });

  it("Musical chairs: the reference passes 60 more heaps; route() told to avoid nothing fails most of them", () => {
    const l = levelById("musical-chairs")!;
    const tests = Array.from({ length: 60 }, (_, k) => ({ name: `S${k}`, seed: 100 + k }));
    const run = (src: string) => verifySolution({ level: l.config, source: src, tests, runtime: createJsRuntime() });
    const ref = run(solutionFor(l));
    expect(ref.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
    expect(Math.max(...ref.tests.map((t) => t.ticks!))).toBeLessThanOrEqual(80);
    expect(run(read("decoys/musical-chairs/route-avoid-nothing.js")).tests.filter((t) => !t.passed).length).toBeGreaterThanOrEqual(30);
  });

  it("Musical chairs, accepted alternatives: the hand-written breadth-first search (the reference until 2026-12-21); route() round every neighbour, or only the parked ones", () => {
    const l = levelById("musical-chairs")!;
    const ticks = (src: string) => {
      const r = verify(l, src);
      expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
      return r.tests.map((t) => t.ticks);
    };
    expect(ticks(OLD_MUSICAL_CHAIRS_BFS)).toEqual([51, 57, 43, 38, 45, 34]);
    const ROUTE = "route(p.x, p.y, PIXELS.filter((q, i) => filled[i]))";
    expect(solutionFor(l)).toContain(ROUTE);
    expect(ticks(solutionFor(l).replace(ROUTE, "route(p.x, p.y, nbs.map((n) => ({ x: me.x + n.dx, y: me.y + n.dy })))"))).toHaveLength(6);
    expect(ticks(solutionFor(l).replace(ROUTE, "route(p.x, p.y, nbs.filter(isParked).map((n) => ({ x: me.x + n.dx, y: me.y + n.dy })))"))).toHaveLength(6);
  });

  it("Musical chairs, the other way: Encore's gossip and turns from before the split still pass (saved code moved here)", () => {
    const l = levelById("musical-chairs")!;
    const r = verify(l, OLD_ENCORE);
    expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
    expect(r.tests.map((t) => t.ticks)).toEqual([247, 249, 250, 251, 251, 250]);
  });

  it("Encore: six to twelve drones, a heap wider than the radio in every test, one plan for every count", () => {
    const l = levelById("encore")!;
    expect(l.config.comm.range).toBe(2);
    const counts = l.tests.map((t) => t.droneCount!);
    expect(new Set(counts).size).toBe(l.tests.length); // every test a different count
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(6);
    expect(Math.max(...counts)).toBe(12);
    // the plan is the same in every test (it can't give the count away), and each test's goal is plan().faces[count]
    const faces = (l.config.plan as unknown as { faces: { x: number; y: number; r: number; g: number; b: number }[][] }).faces;
    expect(faces.length).toBe(13);
    expect(faces[0]).toEqual([]);
    for (const t of l.tests) {
      expect(t.plan, t.name).toBeUndefined();
      const cells = (t.goal!.predicate as Extract<GoalPredicate, { type: "picture" }>).cells;
      expect(cells.map((c) => `${c.x},${c.y}:${c.color}`).sort(), t.name).toEqual(faces[t.droneCount!]!.map((p) => `${p.x},${p.y}:${[p.r, p.g, p.b]}`).sort());
    }
    // every face: the centre (8, 8), a hand out to its hour's mark (the red tip), and the 12 o'clock mark
    for (let h = 1; h <= 12; h++) {
      const f = faces[h]!;
      expect(f.filter((p) => p.x === 8 && p.y === 8), `face ${h}`).toHaveLength(1);
      expect(f.filter((p) => p.g === 90), `face ${h}`).toHaveLength(1); // one red tip
      expect(f.some((p) => p.x === 8 && p.y === 12), `face ${h}`).toBe(true);
    }
    expect(new Set(faces.map((g) => JSON.stringify(g))).size).toBe(13); // every hour a different picture
    for (const [i, t] of l.tests.entries()) {
      const cells = spawnCells(l, t);
      expect(commConnected(cells, 2), t.name).toBe(true);
      for (const c of cells) expect(c.y >= 0 && c.y <= 2, `${t.name} (${c.x},${c.y})`).toBe(true);
      // nobody hears the whole swarm: the heap is wider than the radio in every test
      for (const a of cells) expect(cells.filter((b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 2).length, `${l.tests[i]!.name}`).toBeLessThan(cells.length);
    }
  });

  it("Encore: every count that skips the gossip fails, and so does gossip that stops early; the reference has room to spare", () => {
    const l = levelById("encore")!;
    const ref = verify(l, solutionFor(l));
    const ticks = ref.tests.map((t) => t.ticks);
    expect(ticks).toEqual([116, 118, 141, 140, 124, 126]);
    expect(Math.max(...ticks) * 1.25).toBeLessThanOrEqual(l.config.maxTicks);
    const fails = (name: string) => verify(l, read(`decoys/encore/${name}.js`)).tests.filter((t) => !t.passed).length;
    expect(fails("guess-twelve")).toBe(5);
    expect(fails("greedy-for-twelve")).toBe(5);
    expect(fails("chain-round-the-rim")).toBe(6);
    expect(fails("crash-count-the-crowd")).toBe(6);
    expect(fails("crash-max-id-in-sight")).toBe(6);
    expect(fails("crash-short-gossip")).toBe(6);
    expect(fails("crash-max-id-stop-when-quiet")).toBe(5);
  });

  it("Encore, other ways to count: flooding the largest id for twelve ticks, or stopping the roster gossip on the first quiet tick", () => {
    const l = levelById("encore")!;
    const ref = solutionFor(l);
    const maxFlood = ref
      .replace("let t = 0;\n", "let t = 0;\nlet top = id();\n")
      .replace('  broadcast("roster", roster);\n', '  broadcast("roster", roster);\n  for (const n of neighbors()) if ((n.data.top ?? -1) > top) top = n.data.top;\n  broadcast("top", top);\n')
      .replace("plan().faces[drones.length]", "plan().faces[top + 1]");
    expect(maxFlood).toContain("faces[top + 1]");
    const quiet = ref
      .replace("let t = 0;\n", "let t = 0;\nlet known = 1;\nlet done = 0; // the tick my roster stopped growing\n")
      .replace("  // 1. Gossip\n  for", "  // 1. Gossip\n  if (done === 0) for")
      .replace('  broadcast("roster", roster);\n  if (t <= MAX) return;', '  broadcast("roster", roster);\n  const k = roster.filter((c) => c !== null).length;\n  if (done === 0 && t > 1 && k === known) done = t;\n  known = k;\n  if (done === 0) return;')
      .replace("  if (t <= MAX + turn * GAP) return;", "  if (t <= MAX + turn * GAP) return; // launch times as the reference: only the count is earlier");
    expect(quiet).toContain("done = t");
    for (const src of [maxFlood, quiet]) {
      const r = verify(l, src);
      expect(r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.reason}`)).toEqual([]);
    }
  });

  it("verification is deterministic: identical reports across reruns", () => {
    for (const l of LEVELS) {
      const a = verify(l, solutionFor(l));
      const b = verify(l, solutionFor(l));
      expect(b).toEqual(a);
    }
    const beat = levelById("on-the-beat")!;
    const a = verify(beat, beat.starterCode);
    expect(verify(beat, beat.starterCode)).toEqual(a);
    // different pad orders really differ between tests
    expect(new Set(verify(beat, solutionFor(beat)).tests.map((s) => s.hash)).size).toBe(beat.tests.length);
  });

  it("reports a script that fails to load", () => {
    const l = levelById("first-light")!;
    const r = verify(l, "function step(");
    expect(r.passed).toBe(false);
    expect(r.tests[0]!.reason).toMatch(/^script failed to load: drone:1:/);
    expect(r.tests[0]!.ticks).toBe(0);
  });
});

/** Centre stage: the designer's own solution, as first written (with the fix: no broadcast before the rank is known). */
const DESIGNER = `const PALETTE = plan().palette;
function get_rank(some_neighbs) {
  if (some_neighbs.length > 0) {
    const ranked = some_neighbs.map((n) => n.rank).filter((n) => n !== null);
    if (ranked.length > 0) return Math.max(...ranked);
  }
  return null;
}
let rank = null;
function step() {
  const { y } = pos();
  if (rank === null) {
    const neighbs = neighbors().map((n) => {
      let n_rank = null;
      if ("rank" in n.data) n_rank = n.data["rank"];
      return { dx: n.dx, dy: n.dy, rank: n_rank };
    });
    const lefties = neighbs.filter((n) => n.dx === -1);
    const righties = neighbs.filter((n) => n.dx === 1);
    if (lefties.length === 0 || righties.length === 0) {
      rank = 0;
    } else {
      const left_rank = get_rank(lefties);
      const right_rank = get_rank(righties);
      if (left_rank !== null) rank = left_rank + 1;
      else if (right_rank !== null) rank = right_rank + 1;
    }
  }
  if (rank === null) return;
  broadcast("rank", rank);
  const {r,g,b} = PALETTE[rank];
  light(r,g,b);
  if (y <= rank) move(0,1);
}
`;

/** Centre stage: the level's first reference (to 2026-12-19), both counts packed into one number. An accepted alternative. */
const PACKED = `// Centre stage: reference solution.
// Every drone needs two numbers: its place from the left end of the line, l,
// and from the right end, r, both counting from 0. It flies min(l, r) + 1
// cells straight forward along its own column and shows that distance's
// colour, so no two drones ever want the same cell. The mountain lies flat
// on the field, its peak pointing away from the pad.
// Both counts ripple along the line as in Count off, one from each end. The
// radio carries one small number per tick, so both travel packed in one:
// (l + 1) * 16 + (r + 1), with 0 for "not known yet" (13 drones: at most 221).
// Nobody leaves the pad until it knows both numbers. Drone k from the left
// learns l on tick k + 1 and r on tick N - k, so neighbours set off a tick
// apart and are never more than one cell apart front to back: the drone
// beside you never leaves radio range, and "nobody just to my left" always
// means "I'm the end".

const PALETTE = plan().palette;

let l = null; // my place from the left end, counting from 0
let r = null; // and from the right end

function step() {
  const { y } = pos();
  let seenL = false;
  let seenR = false;
  for (const n of neighbors()) {
    const w = n.data.v ?? 0;
    if (n.dx === -1) {
      seenL = true;
      if (w >= 16) l = Math.floor(w / 16);
    }
    if (n.dx === 1) {
      seenR = true;
      if (w % 16 > 0) r = w % 16;
    }
  }
  if (!seenL) l = 0;
  if (!seenR) r = 0;
  let v = 0;
  if (l !== null) v += (l + 1) * 16;
  if (r !== null) v += r + 1;
  broadcast("v", v);
  if (l !== null && r !== null) {
    const h = Math.min(l, r);
    const c = PALETTE[h];
    if (y <= h) {
      move(0, 1);
    } else {
      light(c.r, c.g, c.b);
    }
  }
}
`;

/** Centre stage, another accepted way: l on odd ticks, r on even ticks. */
const ALTERNATE_TICKS = `// Centre stage, the other way: l on odd ticks, r on even ticks, one key each tick.
const PALETTE = plan().palette;

let t = 0;
let first = true;
let l = null;
let r = null;

function step() {
  t += 1;
  const { y } = pos();
  let seenL = false;
  let seenR = false;
  for (const n of neighbors()) {
    if (n.dx === -1) {
      seenL = true;
      if (l === null && "l" in n.data) l = n.data.l + 1;
    }
    if (n.dx === 1) {
      seenR = true;
      if (r === null && "r" in n.data) r = n.data.r + 1;
    }
  }
  if (first) {
    if (!seenL) l = 0;
    if (!seenR) r = 0;
    first = false;
  }
  if (t % 2 === 1 && l !== null) broadcast("l", l);
  if (t % 2 === 0 && r !== null) broadcast("r", r);
  if (l !== null && r !== null) {
    const h = Math.min(l, r);
    const c = PALETTE[h];
    if (y <= h) {
      move(0, 1);
    } else {
      light(c.r, c.g, c.b);
    }
  }
}
`;

/** Centre stage, packed and faster: also hear the drone two cells away. An accepted alternative. */
const TWO_CELLS = `const PALETTE = plan().palette;
let l = null;
let r = null;
function step() {
  const { y } = pos();
  let seenL = false;
  let seenR = false;
  for (const n of neighbors()) {
    const w = n.data.v ?? 0;
    if (n.dx < 0) { if (n.dx === -1) seenL = true; if (w >= 16 && l === null) l = Math.floor(w / 16) - 1 - n.dx; }
    if (n.dx > 0) { if (n.dx === 1) seenR = true; if (w % 16 > 0 && r === null) r = w % 16 - 1 + n.dx; }
  }
  if (!seenL) l = 0;
  if (!seenR) r = 0;
  let v = 0;
  if (l !== null) v += (l + 1) * 16;
  if (r !== null) v += r + 1;
  broadcast("v", v);
  if (l !== null && r !== null) {
    const h = Math.min(l, r);
    const c = PALETTE[h];
    if (y <= h) move(0, 1); else light(c.r, c.g, c.b);
  }
}
`;

// Measured goal ticks per test (update deliberately when a level changes).
const ROW_TICKS = [16, 20, 23, 21, 20, 21];
const MERGE_TICKS = [24, 22, 20, 20, 22, 23];

// Right of way, the other way: Dibs's two-phase reservation from before the split (2026-12-18).
const TWO_PHASE = `let t = 0;
let want = null;
function step() {
  t += 1;
  const { x, y } = pos();
  if (y === 0) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  if (t % 2 === 1) {
    want = null;
    if (!taken(x, y - 1)) want = { x: x, y: y - 1 };
    else if (y === 1 && !taken(x + 1, y)) want = { x: x + 1, y: y };
    broadcast("want", want);
  } else if (want !== null) {
    for (const n of nbs) {
      const w = n.data.want ?? null;
      if (w !== null && w.x === want.x && w.y === want.y && n.id < id()) return;
    }
    move(want.x - x, want.y - y);
  }
}
`;
const TWO_PHASE_TICKS = [28, 36, 42, 38, 36, 38];

// Merge, the old 1-8 Dibs reference (2026-12-18 to 2026-12-19): two-phase
// reservation on a shared clock. Odd ticks: claim the next cell and broadcast it;
// even ticks: move unless a lower id claimed the same cell.
const RESERVATION = `const me = plan()[id()];
let t = 0;
let want = null;
function next(x, y) {
  if (x === me.x) return { x: x, y: y - 1 };
  const east = me.x > x;
  const lane = east ? 1 : 2;
  if (y > lane) return { x: x, y: y - 1 };
  return { x: east ? x + 1 : x - 1, y: y };
}
function step() {
  t += 1;
  const { x, y } = pos();
  if (x === me.x && y === me.y) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  if (t % 2 === 1) {
    const c = next(x, y);
    want = taken(c.x, c.y) ? null : c;
    broadcast("want", want);
  } else if (want !== null) {
    for (const n of nbs) {
      const w = n.data.want ?? null;
      if (w !== null && w.x === want.x && w.y === want.y && n.id < id()) return;
    }
    move(want.x - x, want.y - y);
  }
}
`;
const RESERVATION_TICKS = [46, 42, 38, 36, 40, 42];

// Merge, the cautious way: a drone going down waits while anyone not yet home
// is on either side of the cell below (not only the side its lane comes from).
const LANES_FIRST = `const me = plan()[id()];
function next(x, y) {
  if (x === me.x) return { x: x, y: y - 1 };
  const east = me.x > x;
  const lane = east ? 1 : 2;
  if (y > lane) return { x: x, y: y - 1 };
  return { x: east ? x + 1 : x - 1, y: y };
}
function step() {
  const { x, y } = pos();
  if (x === me.x && y === me.y) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  const c = next(x, y);
  if (taken(c.x, c.y)) return;
  if (c.x === x && c.y > 0 && (taken(c.x - 1, c.y) || taken(c.x + 1, c.y))) return;
  move(c.x - x, c.y - y);
}
`;
const LANES_FIRST_TICKS = [28, 22, 25, 25, 24, 23];

// Merge by prediction: plan() lists every berth, so a neighbour's next
// cell can be worked out from plan()[n.id]; give way to a lower id that will want mine.
const PREDICT = `function next(b, x, y) {
  if (x === b.x) return { x: x, y: y - 1 };
  const east = b.x > x;
  const lane = east ? 1 : 2;
  if (y > lane) return { x: x, y: y - 1 };
  return { x: east ? x + 1 : x - 1, y: y };
}
function step() {
  const me = plan()[id()];
  const { x, y } = pos();
  if (x === me.x && y === me.y) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  const c = next(me, x, y);
  if (taken(c.x, c.y)) return;
  for (const n of nbs) {
    const b = plan()[n.id];
    const nx = x + n.dx;
    const ny = y + n.dy;
    if (n.id > id() || (nx === b.x && ny === b.y)) continue;
    const d = next(b, nx, ny);
    if (d.x === c.x && d.y === c.y) return;
  }
  move(c.x - x, c.y - y);
}
`;
const PREDICT_TICKS = [25, 23, 21, 20, 22, 23];

/** Encore before the split (2026-12-19): gossip a roster, match front row first to the farthest pixel, fly in turn. Saved Encore code moved to Musical chairs, where this still passes. */
const OLD_ENCORE = `// Encore: reference solution.
//
// 1. Gossip. Every drone keeps a roster: roster[i] is where drone i started,
//    packed as x + 16 * y (null until heard of). Each tick it copies in what
//    its neighbours know and says the whole roster again. The heap is
//    connected and has N drones, so after N ticks every roster is complete,
//    and they are all the same.
// 2. Match. Everyone sorts the same roster the same way: front row (largest
//    y) first, then left to right. That is the launch order. The pixels are
//    sorted the same way, farthest first. The k-th drone to launch takes the
//    k-th pixel. Same data, same code, same answer: nobody has to negotiate.
// 3. Fly in turn, GAP ticks apart: forward to travel row 3, along it to the
//    pixel's column, forward into the pixel. The front row leaves first, so
//    the cells ahead of a waiting drone are already empty; far pixels fill
//    first, so nobody flies through a filled pixel; and GAP is longer than
//    any flight, so only one drone is in the air at a time.

const N = plan().length; // twelve pixels, so twelve drones
const GAP = 20; // ticks between launches: longer than the longest flight
const TRAVEL_ROW = 3;
const home = pos();

const roster = [];
for (let i = 0; i < N; i++) roster.push(null);
roster[id()] = home.x + 16 * home.y;

let t = 0;
let turn = null; // my place in the launch order, counting from 0
let target = null; // my pixel

// front row first, then left to right
const byRowThenX = (a, b) => b.y - a.y || a.x - b.x;

function step() {
  t += 1;

  // 1. Gossip
  for (const n of neighbors()) {
    const theirs = n.data.roster ?? null;
    if (theirs === null) continue;
    for (let i = 0; i < N; i++) {
      if (roster[i] === null) roster[i] = theirs[i];
    }
  }
  broadcast("roster", roster);
  if (t <= N) return;

  // 2. Match, once
  if (target === null) {
    const drones = roster.map((c, i) => ({ id: i, x: c % 16, y: Math.floor(c / 16) }));
    drones.sort(byRowThenX);
    turn = drones.findIndex((d) => d.id === id());
    const pixels = plan().slice().sort(byRowThenX);
    target = pixels[turn];
  }

  // 3. Fly in turn
  if (t <= N + turn * GAP) return;
  const { x, y } = pos();
  if (x !== target.x) {
    if (y < TRAVEL_ROW) {
      move(0, 1);
    } else {
      move(x < target.x ? 1 : -1, 0);
    }
  } else if (y < target.y) {
    move(0, 1);
  } else {
    light(target.r, target.g, target.b);
  }
}
`;

/** Musical chairs: the reference until route() arrived (2026-12-21), with its own breadth-first search. An accepted alternative. */
const OLD_MUSICAL_CHAIRS_BFS = `// Musical chairs: reference solution. First come, first served.
//
// Every drone heads for the nearest pixel it hasn't seen filled, parks on it
// and lights up. Three rules keep it safe and moving:
// 1. Claim the nearest free pixel. A pixel is filled once a drone has parked
//    on it (it says so: broadcast("parked", 1)). Pick again every tick: if
//    someone parks on yours first, take the next nearest.
// 2. Route round parked drones. A breadth-first search from the target
//    through every cell not known to hold a parked drone gives each cell its
//    distance to the target; step to a neighbouring cell that is closer.
//    Flying straight at the pixel gets stuck behind a parked drone.
// 3. Give way to lower ids. Enter a cell only if it is empty and no drone
//    that might move, with a lower id than mine, is next to it: two drones
//    can never pick the same cell. A drone blocked for three ticks steps
//    aside at random, which breaks any standoff.

const W = 16;
const H = 12;
const PIXELS = plan();
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const filled = PIXELS.map(() => false);
let target = null; // index of the pixel I'm heading for
let parked = false;
let blocked = 0; // ticks in a row I couldn't move

const dist = (ax, ay, bx, by) => Math.abs(ax - bx) + Math.abs(ay - by);
const onMap = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

function step() {
  const me = pos();
  if (parked) {
    broadcast("parked", 1);
    return;
  }
  broadcast("parked", 0);
  const nbs = neighbors();
  const isParked = (n) => (n.data.parked ?? 0) === 1;

  // 1. Claim the nearest pixel not seen filled (keep mine on a tie)
  PIXELS.forEach((q, i) => {
    if (nbs.some((n) => isParked(n) && me.x + n.dx === q.x && me.y + n.dy === q.y)) filled[i] = true;
  });
  let best = Infinity;
  PIXELS.forEach((q, i) => {
    if (filled[i]) return;
    const d = dist(me.x, me.y, q.x, q.y) - (i === target ? 0.5 : 0);
    if (d < best) {
      best = d;
      target = i;
    }
  });
  const p = PIXELS[target];
  if (me.x === p.x && me.y === p.y) {
    parked = true;
    broadcast("parked", 1);
    light(p.r, p.g, p.b);
    return;
  }

  // 2. Route round parked drones: distances to the target, breadth first
  const wall = [];
  const steps = [];
  for (let i = 0; i < W * H; i++) {
    wall.push(false);
    steps.push(-1);
  }
  for (const n of nbs) if (isParked(n)) wall[me.x + n.dx + W * (me.y + n.dy)] = true;
  PIXELS.forEach((q, i) => {
    if (filled[i]) wall[q.x + W * q.y] = true;
  });
  const mine = me.x + W * me.y;
  const queue = [p.x + W * p.y];
  steps[queue[0]] = 0;
  for (let head = 0; head < queue.length && steps[mine] < 0; head++) {
    const c = queue[head];
    const cx = c % W;
    const cy = (c - cx) / W;
    for (const [dx, dy] of DIRS) {
      const x = cx + dx;
      const y = cy + dy;
      const k = x + W * y;
      if (x < 0 || y < 0 || x >= W || y >= H || wall[k] || steps[k] >= 0) continue;
      steps[k] = steps[c] + 1;
      queue.push(k);
    }
  }

  // 3. Give way: enter only an empty cell no lower id that might move is next to
  const canEnter = (x, y) =>
    onMap(x, y) &&
    !nbs.some((n) => me.x + n.dx === x && me.y + n.dy === y) &&
    !nbs.some((n) => !isParked(n) && n.id < id() && dist(me.x + n.dx, me.y + n.dy, x, y) === 1);

  const here = steps[mine];
  for (const [dx, dy] of DIRS) {
    const v = onMap(me.x + dx, me.y + dy) ? steps[me.x + dx + W * (me.y + dy)] : -1;
    if (v >= 0 && (here < 0 || v < here) && canEnter(me.x + dx, me.y + dy)) {
      blocked = 0;
      move(dx, dy);
      return;
    }
  }
  blocked += 1;
  if (blocked >= 3) {
    const free = DIRS.filter(([dx, dy]) => canEnter(me.x + dx, me.y + dy));
    if (free.length > 0) {
      const [dx, dy] = free[Math.floor(random() * free.length)];
      blocked = 0;
      move(dx, dy);
    }
  }
}
`;
