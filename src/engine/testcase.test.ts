import { describe, expect, it } from "vitest";
import { gatherLevel } from "./levels";
import { applyTestCase, DEFAULT_TEST_SEED, droneCountRange, implicitTest, testTitle } from "./testcase";
import { normalizeLevel, placeSpawns } from "./level";
import { Xoshiro128ss } from "./prng";
import type { GoalConfig } from "./types";

describe("test cases", () => {
  const level = gatherLevel(4);
  it("use the level's spawn and the default seed unless they override them", () => {
    expect(applyTestCase(level, { name: "Test 1" })).toEqual({ level, seed: DEFAULT_TEST_SEED });
    const spawn = { mode: "fixed" as const, cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }] };
    const r = applyTestCase(level, { name: "Test 2", seed: 7, spawn });
    expect(r.seed).toBe(7);
    expect(r.level.spawn).toBe(spawn);
    expect(r.level.goal).toBe(level.goal);
    expect(level.spawn.mode).toBe("random_in_zone"); // the level itself is untouched
  });
  it("may replace the drone count, goal and plan, leaving the rest (and the level) alone", () => {
    const cells = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }];
    const spawn = { mode: "fixed" as const, cells };
    const goal: GoalConfig = { predicate: { type: "picture", cells: [{ x: 1, y: 1 }] }, holdTicks: 3 };
    const plan = { palette: [[1, 2, 3]] };
    const r = applyTestCase(level, { name: "Test 3", droneCount: 3, spawn, goal, plan, boot: [1, 1, 5] });
    expect(r.level).toEqual({ ...level, droneCount: 3, spawn, goal, plan, boot: [1, 1, 5] });
    expect(level.droneCount).toBe(4);
    expect(level.goal).not.toBe(goal);
    expect(level.plan).not.toBe(plan);
    // Each test's config stands on its own: it normalises and places its own swarm.
    expect(placeSpawns(normalizeLevel(r.level), Xoshiro128ss.fromSeed(r.seed))).toEqual(cells);
    // A plan of null is still a replacement; an absent field is not.
    expect(applyTestCase({ ...level, plan: { a: 1 } }, { name: "T", plan: null }).level.plan).toBeNull();
    expect(applyTestCase(level, { name: "T" }).level).toBe(level);
  });
  it("report the range of drone counts across a level's tests", () => {
    expect(droneCountRange(level, [{ name: "Test 1" }])).toEqual({ min: 4, max: 4 });
    expect(droneCountRange(level, [{ name: "Test 1" }, { name: "Test 2", droneCount: 9 }, { name: "Test 3", droneCount: 2 }])).toEqual({ min: 2, max: 9 });
    expect(droneCountRange(level, [])).toEqual({ min: 4, max: 4 });
  });
  it("have player-facing titles and a sandbox default", () => {
    expect(testTitle({ name: "Test 2", label: "shuffled" })).toBe("Test 2: shuffled");
    expect(testTitle({ name: "Test 1" })).toBe("Test 1");
    expect(implicitTest()).toEqual({ name: "Test 1", seed: DEFAULT_TEST_SEED });
  });
});
