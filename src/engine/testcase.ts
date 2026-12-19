// Test cases: the fixed, named situations a level is verified on ("Test 1",
// "Test 2: shuffled", ...). Players pick tests, never seeds. A test may
// override the level's spawn (e.g. an explicit fixed cell list) and may carry
// a seed, which only feeds math.random and any generated spawn, and may give
// every drone its own boot tick (staggered boot) and schedule level-caused
// failures, and move the pallets, the shelves and the orders (Act 2). It may also replace the level's drone count, goal and plan (a
// level whose swarm size differs between tests: Centre stage). Each test's
// resulting config is validated on its own (src/levels/schema.ts runs
// normalizeLevel and the spawn on every test).

import type { Cell, FailureConfig, GoalConfig, LevelConfig, OrderConfig, ShelfConfig, SpawnConfig } from "./types";
import type { DroneValue } from "./vm";

export interface TestCase {
  /** Shown to the player: "Test 1", "Test 2", ... Unique within a level. */
  name: string;
  /** Optional short description, e.g. "reversed pad" (shown as a tooltip and in results). */
  label?: string;
  /** Internal: seeds math.random and generated spawns. Default DEFAULT_TEST_SEED. */
  seed?: number;
  /** Replaces the level's spawn for this test. */
  spawn?: SpawnConfig;
  /** Replaces the level's boot ticks for this test (LevelConfig.boot: by drone id). */
  boot?: number[];
  /** Replaces the level's drone count for this test. A fixed spawn (and boot
   *  ticks, if any) must then list as many entries: give the test its own. */
  droneCount?: number;
  /** Replaces the level's goal for this test. */
  goal?: GoalConfig;
  /** Replaces the level's plan() data for this test. */
  plan?: DroneValue;
  /** Replaces the level's failure schedule for this test (LevelConfig.failures). */
  failures?: FailureConfig[];
  /** Replaces the level's pallets for this test (LevelConfig.pallets): Act 2's
   *  randomness step 3, the pallets stand somewhere else in each test. */
  pallets?: Cell[];
  /** Replaces the level's shelves for this test (LevelConfig.shelves). */
  shelves?: ShelfConfig[];
  /** Replaces the level's orders for this test (LevelConfig.orders). */
  orders?: OrderConfig[];
}

/** The fields a test case may carry (the level file validator refuses others). */
export const TEST_CASE_FIELDS = ["name", "label", "seed", "spawn", "boot", "droneCount", "goal", "plan", "failures", "pallets", "shelves", "orders"] as const;

export const DEFAULT_TEST_SEED = 1;

/** The level config and seed a test case runs with. Fields the test doesn't
 *  set come from the level; the level itself is never changed. */
export function applyTestCase(level: LevelConfig, test: TestCase): { level: LevelConfig; seed: number } {
  let run = level;
  if (test.spawn) run = { ...run, spawn: test.spawn };
  if (test.boot) run = { ...run, boot: test.boot };
  if (test.droneCount !== undefined) run = { ...run, droneCount: test.droneCount };
  if (test.goal) run = { ...run, goal: test.goal };
  if (test.plan !== undefined) run = { ...run, plan: test.plan };
  if (test.failures) run = { ...run, failures: test.failures };
  if (test.pallets) run = { ...run, pallets: test.pallets };
  if (test.shelves) run = { ...run, shelves: test.shelves };
  if (test.orders) run = { ...run, orders: test.orders };
  return {
    level: run,
    seed: (test.seed ?? DEFAULT_TEST_SEED) >>> 0,
  };
}

/** The drone counts a level's tests run with, smallest and largest (equal
 *  unless tests override droneCount). */
export function droneCountRange(level: LevelConfig, tests: readonly TestCase[]): { min: number; max: number } {
  const counts = tests.length ? tests.map((t) => t.droneCount ?? level.droneCount) : [level.droneCount];
  return { min: Math.min(...counts), max: Math.max(...counts) };
}

/** "Test 2: shuffled" */
export function testTitle(t: TestCase): string {
  return t.label ? `${t.name}: ${t.label}` : t.name;
}

/** The single implicit test of a sandbox level. */
export function implicitTest(seed = DEFAULT_TEST_SEED): TestCase {
  return { name: "Test 1", seed };
}
