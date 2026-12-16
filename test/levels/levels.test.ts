// Act 1 levels with the real Lua VM: reference solutions pass on every test
// case, starters do not, naive solutions fail where intended, and verification
// is deterministic.

import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { keyframesOf } from "../../src/engine/goals";
import { applyTestCase } from "../../src/engine/testcase";
import type { GoalPredicate, PictureCell } from "../../src/engine/types";
import { LEVELS, levelById, type Level } from "../../src/levels/index";
import { validateLevelFile } from "../../src/levels/schema";
import { verifySolution } from "../../src/verify/verify";
import { loadLuaRuntime } from "../../src/vm/index";
import type { LuaRuntime } from "../../src/vm/types";

const solution = (name: string) => readFileSync(new URL(`../../src/levels/solutions/${name}.lua`, import.meta.url), "utf8");
const solutionFor = (l: Level) => solution(l.starter.replace(/\.lua$/, ""));

let runtime: LuaRuntime;
beforeAll(async () => {
  runtime = await loadLuaRuntime();
});

const verify = (l: Level, source: string) => verifySolution({ level: l.config, source, tests: l.tests, runtime });

describe("level registry", () => {
  it("every level says how to proceed: at least two nudges, gentlest first", () => {
    for (const l of LEVELS) {
      expect(l.nudges?.length ?? 0, l.id).toBeGreaterThanOrEqual(2);
      for (const n of l.nudges!) expect(n.split("`").length % 2, `${l.id}: unbalanced backticks in "${n}"`).toBe(1);
    }
  });

  it("loads Act 1 in order, all marked as drafts, with plan data and no per-level view", () => {
    expect(LEVELS.map((l) => l.id)).toEqual(["first-light", "crossing-paths", "out-of-the-van", "head-count", "count-off", "on-the-beat"]);
    for (const l of LEVELS) {
      expect(l.meta.draft, l.id).toBe(true);
      expect(l.config).not.toHaveProperty("view");
      expect(l.config.plan).toBeDefined();
      expect(l.tests.map((t) => t.name)).toEqual(l.tests.map((_, i) => `Test ${i + 1}`));
      expect(l.starterCode.length).toBeGreaterThan(0);
    }
  });

  it("launch pads are row 0, the near edge (y grows forward), in every test", () => {
    for (const l of LEVELS) {
      for (const t of l.tests) {
        const s = applyTestCase(l.config, t).level.spawn;
        const ys = s.mode === "fixed" ? s.cells.map((c) => c.y) : s.zones.map((z) => z.y + z.h - 1);
        expect(Math.max(...ys), `${l.id} ${t.name}`).toBe(0);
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
    for (const id of ["first-light", "crossing-paths", "out-of-the-van", "head-count", "count-off"]) {
      const l = levelById(id)!;
      const goal = cellsOf(l.config.goal!.predicate).map((c) => key(c, c.color)).sort();
      expect(slotKeys(l.config.plan as unknown as Slot[]), id).toEqual(goal);
      expect((l.config.plan as unknown[]).length).toBe(l.config.droneCount);
    }
    const beat = levelById("on-the-beat")!;
    const frames = (beat.config.plan as unknown as { frames: Slot[][] }).frames;
    const kfs = keyframesOf(beat.config.goal!);
    expect(frames.length).toBe(kfs.length);
    kfs.forEach((k, i) => expect(slotKeys(frames[i]!)).toEqual(cellsOf(k.predicate).map((c) => key(c, c.color)).sort()));
  });

  it("Crossing paths assigns every pixel to the drone whose plan entry it is (binding)", () => {
    const l = levelById("crossing-paths")!;
    const cells = (l.config.goal!.predicate as Extract<GoalPredicate, { type: "picture" }>).cells;
    const plan = l.config.plan as unknown as { x: number; y: number }[];
    expect(cells.map((c) => c.drone)).toEqual(plan.map((_, i) => i + 1));
    cells.forEach((c) => expect({ x: c.x, y: c.y }).toEqual({ x: plan[c.drone! - 1]!.x, y: plan[c.drone! - 1]!.y }));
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
});

describe("Act 1 with real Lua", () => {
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
      "first-light": { codeSize: 79, ticks: 18, drones: 8, energy: 204 },
      "crossing-paths": { codeSize: 113, ticks: 99, drones: 12, energy: 95 },
      "out-of-the-van": { codeSize: 80, ticks: 18, drones: 10, energy: 234 },
      "head-count": { codeSize: 111, ticks: 22, drones: 8, energy: 251 },
      "count-off": { codeSize: 169, ticks: 33, drones: 12, energy: 353 },
      "on-the-beat": { codeSize: 265, ticks: 67, drones: 10, energy: 626 },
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
    // 1-2's plan is colourless (no r, g, b), so 1-1's code pasted as is fails on light(nil, ...) at once.
    const verbatim = verify(l, solution("first_light"));
    const o = verbatim.tests[0]!.outcome;
    expect(o).toMatchObject({ kind: "crash", tick: 1 });
    expect(o?.kind === "crash" && o.crashes[0]).toMatchObject({ reason: "error", message: expect.stringMatching(/bad argument #1 to 'light'/) });
    // Without its light() call, it flies out and the two ends meet in the middle.
    const r = verify(l, solution("first_light").replace(/^\s*light\(me\.r, me\.g, me\.b\)\n/m, ""));
    for (const s of r.tests) {
      expect(s.outcome?.kind).toBe("crash");
      expect(s.outcome).toMatchObject({ kind: "crash", tick: 4, crashes: [{ reason: "contest", drones: [10, 11], cells: [{ x: 8, y: 3 }] }] });
      expect(s.reason).toBe("crash at tick 4: drones 10, 11 all moved into (8,3)");
    }
  });

  it("Out of the van: the starter trusts id(), passes Test 1 and crashes on every shuffled pad", () => {
    const l = levelById("out-of-the-van")!;
    const r = verify(l, l.starterCode);
    expect(r.tests[0]!.passed).toBe(true);
    expect(r.tests.slice(1).map((s) => s.outcome?.kind)).toEqual(l.tests.slice(1).map(() => "crash"));
  });

  it("Head count: Out of the van's plan()[x - 2] passes only the one-block test", () => {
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
    const byId = `
frame = 1
t = 0
function step()
  t = t + 1
  local s = plan().frames[frame][id()]
  local x, y = pos()
  if y < s.y then move(0, 1) elseif x < s.x then move(1, 0) elseif x > s.x then move(-1, 0)
  else light(s.r, s.g, s.b) end
  if t % 40 == 0 and frame < 3 then frame = frame + 1 end
end`;
    const r = verify(l, byId);
    expect(r.passed).toBe(false);
    expect(r.tests.slice(1).every((s) => !s.passed)).toBe(true);
    expect(r.tests.slice(1).some((s) => s.outcome?.kind === "crash")).toBe(true);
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
