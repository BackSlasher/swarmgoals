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

describe("level registry", () => {
  it("every level says how to proceed: at least two nudges, gentlest first", () => {
    for (const l of LEVELS) {
      expect(l.nudges?.length ?? 0, l.id).toBeGreaterThanOrEqual(2);
      for (const n of l.nudges!) expect(n.split("`").length % 2, `${l.id}: unbalanced backticks in "${n}"`).toBe(1);
    }
  });

  it("loads Act 1 in order, all marked as drafts, with plan data and no per-level view", () => {
    expect(LEVELS.map((l) => l.id)).toEqual(["first-light", "crossing-paths", "out-of-the-van", "head-count", "count-off", "on-the-beat", "dibs", "wake-up-call", "encore"]);
    for (const l of LEVELS) {
      expect(l.meta.draft, l.id).toBe(true);
      expect(l.config).not.toHaveProperty("view");
      expect(l.config.plan).toBeDefined();
      expect(l.tests.map((t) => t.name)).toEqual(l.tests.map((_, i) => `Test ${i + 1}`));
      expect(l.starterCode.length).toBeGreaterThan(0);
    }
  });

  it("launch pads are row 0, the near edge (y grows forward), in every test; Encore's staging area is rows 0 to 2", () => {
    // Dibs is the exception: the wind left the drones over the water, and row 0 is where they land.
    for (const l of LEVELS.filter((x) => x.id !== "dibs")) {
      for (const t of l.tests) {
        const s = applyTestCase(l.config, t).level.spawn;
        const lo = s.mode === "fixed" ? s.cells.map((c) => c.y) : s.zones.map((z) => z.y);
        const hi = s.mode === "fixed" ? s.cells.map((c) => c.y) : s.zones.map((z) => z.y + z.h - 1);
        expect(Math.min(...lo), `${l.id} ${t.name}`).toBe(0);
        expect(Math.max(...hi), `${l.id} ${t.name}`).toBeLessThanOrEqual(l.id === "encore" ? 2 : 0);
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
    for (const id of ["first-light", "crossing-paths", "out-of-the-van", "head-count", "count-off", "encore"]) {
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
    expect(LEVELS.filter((l) => l.planIndex === "id").map((l) => l.id)).toEqual(["first-light", "crossing-paths"]);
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
    expect(() => validateLevelFile({ ...good, planIndex: "id", config: { ...good.config, plan: { a: 1 } } }, "x.json")).toThrow(/one entry per drone/);
    expect(() => validateLevelFile({ ...good, config: { ...good.config, goal: undefined } }, "x.json")).toThrow(/goal is required/);
    expect(() => validateLevelFile({ ...good, config: { ...good.config, droneCount: 9 } }, "x.json")).toThrow(/fixed spawn lists 8 cells for 9 drones/);
    expect(() => validateLevelFile({ ...good, config: { ...good.config, plan: { x: Infinity } } }, "x.json")).toThrow(/finite/);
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

  it("the Brief's technical line gives the drone range when tests differ, and radio limits only when a level sets its own", () => {
    expect(limitsLine(levelById("count-off")!)).toBe("12 drones, comm range 2, time limit 150 ticks, 50,000 instructions per tick, 512 KiB memory, 5 tests.");
    const l = levelById("count-off")!;
    const small = { config: { ...l.config, comm: { ...l.config.comm, maxKeys: 1, maxValueBytes: 3 } }, tests: [{ name: "Test 1" }, { name: "Test 2", droneCount: 7 }, { name: "Test 3", droneCount: 13 }] };
    expect(limitsLine(small)).toBe("7 to 13 drones (it varies by test), comm range 2, radios carry 1 broadcast key per tick of at most 3 bytes each, time limit 150 ticks, 50,000 instructions per tick, 512 KiB memory, 3 tests.");
  });
});

describe("Act 1 on the JS runtime", () => {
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
      dibs: { codeSize: 224, ticks: 42, drones: 8, energy: 61 },
      encore: { codeSize: 367, ticks: 251, drones: 12, energy: 1548 },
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

  describe("Dibs", () => {
    const l = levelById("dibs")!;
    const decoy = (name: string) => read(`decoys/dibs/${name}.js`);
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

    it("the reference beats curfew by at least 25% on every test", () => {
      const r = verify(l, solutionFor(l));
      for (const t of r.tests) expect(t.ticks * 1.25, t.name).toBeLessThanOrEqual(l.config.maxTicks);
    });

    it("moving without a claim crashes on at least four tests, Test 1 among them", () => {
      for (const name of ["crash-down-or-sidestep", "crash-claim-and-go"]) {
        const r = verify(l, decoy(name));
        expect(r.tests.filter((t) => t.outcome?.kind === "crash").length, name).toBeGreaterThanOrEqual(4);
        expect(r.tests[0]!.outcome?.kind, name).toBe("crash");
      }
      expect(verify(l, l.starterCode).tests[0]!.outcome?.kind).toBe("crash");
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

  it("Encore: a heap in the staging area, comm-connected in every test, and Head count's rank crashes in every test", () => {
    const l = levelById("encore")!;
    expect(l.config.comm.range).toBe(3);
    const cellsOf = (t: TestCase) => {
      const run = applyTestCase(l.config, t);
      return placeSpawns(normalizeLevel(run.level), Xoshiro128ss.fromSeed(run.seed));
    };
    const layouts = l.tests.map((t) => cellsOf(t));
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
    const r = verify(l, read("decoys/encore/crash-count-the-crowd.js"));
    expect(r.tests.map((s) => s.outcome?.kind)).toEqual(l.tests.map(() => "crash"));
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

