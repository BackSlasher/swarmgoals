// Test cases: the fixed, named situations a level is verified on ("Test 1",
// "Test 2: shuffled", ...). Players pick tests, never seeds. A test may
// override the level's spawn (e.g. an explicit fixed cell list) and may carry
// a seed, which only feeds math.random and any generated spawn, and may give
// every drone its own boot tick (staggered boot).

import type { LevelConfig, SpawnConfig } from "./types";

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
}

export const DEFAULT_TEST_SEED = 1;

/** The level config and seed a test case runs with. */
export function applyTestCase(level: LevelConfig, test: TestCase): { level: LevelConfig; seed: number } {
  let run = level;
  if (test.spawn) run = { ...run, spawn: test.spawn };
  if (test.boot) run = { ...run, boot: test.boot };
  return {
    level: run,
    seed: (test.seed ?? DEFAULT_TEST_SEED) >>> 0,
  };
}

/** "Test 2: shuffled" */
export function testTitle(t: TestCase): string {
  return t.label ? `${t.name}: ${t.label}` : t.name;
}

/** The single implicit test of a sandbox level. */
export function implicitTest(seed = DEFAULT_TEST_SEED): TestCase {
  return { name: "Test 1", seed };
}
