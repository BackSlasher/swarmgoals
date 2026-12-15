import { describe, expect, it } from "vitest";
import { gatherLevel } from "./levels";
import { applyTestCase, DEFAULT_TEST_SEED, implicitTest, testTitle } from "./testcase";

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
  it("have player-facing titles and a sandbox default", () => {
    expect(testTitle({ name: "Test 2", label: "shuffled" })).toBe("Test 2: shuffled");
    expect(testTitle({ name: "Test 1" })).toBe("Test 1");
    expect(implicitTest()).toEqual({ name: "Test 1", seed: DEFAULT_TEST_SEED });
  });
});
