// Headless verification ("Submit"): run a solution on every test case of a
// level and score it. Pure and deterministic: the same level, source and tests
// always give an identical report. Runs in a worker (see SimHost "verify") and
// in tests.

import { describeCheckpoints } from "../engine/goals";
import { hex32 } from "../engine/hash";
import { codeSize, energyOf, type Scores } from "../engine/scoring";
import { applyTestCase, droneCountRange, type TestCase } from "../engine/testcase";
import type { CrashReport, GoalState, LevelConfig, RunOutcome } from "../engine/types";
import { World } from "../engine/world";
import type { DroneRuntime } from "../engine/vm";

export interface TestResult {
  /** The test case's name and label ("Test 2", "shuffled"). */
  name: string;
  label: string | null;
  passed: boolean;
  /** Short human-readable reason: "goal at tick 120", "crash at tick 9: ...", "time limit ...". */
  reason: string;
  outcome: RunOutcome | null;
  /** Ticks simulated. */
  ticks: number;
  checkpoint: number;
  checkpoints: number;
  checkpointTicks: number[];
  moves: number;
  ledTicks: number;
  energy: number;
  /** Drones the level took out (LevelConfig.failures); not crashes. */
  lost: number;
  /** Script load error, if the program never started. */
  loadError: string | null;
  /** hashState() at the end, hex. */
  hash: string;
}

export interface VerifyReport {
  passed: boolean;
  tests: TestResult[];
  /** Scores are only awarded when every test passes. */
  scores: Scores | null;
  /** Code size is reported even for failing solutions. */
  codeSize: number;
}

export interface VerifyOptions {
  level: LevelConfig;
  source: string;
  tests: TestCase[];
  runtime: DroneRuntime;
  /** Called after each test (for progress reporting). */
  onTest?: (r: TestResult, index: number) => void;
}

function crashText(c: CrashReport): string {
  const cells = c.cells.map((p) => `(${p.x},${p.y})`).join("/");
  switch (c.reason) {
    case "contest":
      return `drones ${c.drones.join(", ")} all moved into ${cells}`;
    case "swap":
      return `drones ${c.drones.join(" and ")} swapped places ${cells}`;
    case "blocked":
      return `drone ${c.drones[0]} moved into ${cells} but drone ${c.drones[1]} stayed there`;
    case "edge":
      return `drone ${c.drones[0]} flew off the map at ${cells}`;
    case "obstacle":
      if (c.hit === "shelf") return `drone ${c.drones[0]} drove the shelf it carries into a resting shelf at ${cells}`;
      return `drone ${c.drones[0]} hit ${c.hit === "pallet" ? "a pallet" : "an obstacle"} at ${cells}`;
    case "error":
      return `drone ${c.drones[0]}'s code failed${c.line ? ` at line ${c.line}` : ""}: ${(c.message ?? "runtime error").replace(/^[^\s:]{1,64}:\d+:\s*/, "")}`;
    case "memory":
      return `drone ${c.drones[0]} ran out of memory${c.line ? ` at line ${c.line}` : ""}`;
  }
}

/** "; 9/12 pixels right, (7,5) wants drone 1 but has drone 3" for an unfinished picture. */
function pictureText(goal: GoalState): string {
  if (!goal.targets || goal.filled === undefined || goal.checkpoint >= goal.checkpoints) return "";
  const w = goal.wrongDrone?.[0];
  const wrong = w ? `, (${w.x},${w.y}) wants drone ${w.want} but has drone ${w.have}${goal.wrongDrone!.length > 1 ? ` (+${goal.wrongDrone!.length - 1} more)` : ""}` : "";
  return `; ${goal.filled}/${goal.targets.length} pixels right${wrong}`;
}

/** "; orders 1/4 done (B is picked but not home; C, D not picked)" for unfinished orders. */
function ordersText(goal: GoalState): string {
  if (!goal.orders || goal.checkpoint >= goal.checkpoints) return "";
  const done = goal.orders.filter((o) => o.done).length;
  const home = goal.orders.filter((o) => o.picked && !o.done).map((o) => o.shelf);
  const todo = goal.orders.filter((o) => !o.picked).map((o) => o.shelf);
  const parts = [...(home.length ? [`${home.join(", ")} ${home.length === 1 ? "is" : "are"} picked but not back home`] : []), ...(todo.length ? [`${todo.join(", ")} not picked`] : [])];
  return `; orders ${done}/${goal.orders.length} done${parts.length ? ` (${parts.join("; ")})` : ""}`;
}

export function describeRun(outcome: RunOutcome | null, goal: GoalState): string {
  const cp = goal.defined && goal.checkpoints > 1 ? `; reached ${describeCheckpoints(goal)}` : "";
  if (!outcome) return `did not finish${cp}`;
  switch (outcome.kind) {
    case "goal":
      return `goal at tick ${outcome.tick}`;
    case "timeout":
      return `time limit (${outcome.tick} ticks) reached${cp}${pictureText(goal)}${ordersText(goal)}`;
    case "crash":
      return `crash at tick ${outcome.tick}: ${outcome.crashes.map(crashText).join("; ")}${cp}`;
  }
}

export function verifyTest(base: LevelConfig, source: string, test: TestCase, runtime: DroneRuntime): TestResult {
  const { level, seed } = applyTestCase(base, test);
  const world = new World({ level, seed, runtime, source, chunkName: "drone" });
  try {
    const loadErrors = world.loadErrors();
    let outcome: RunOutcome | null = null;
    if (loadErrors.length === 0) outcome = world.run(level.maxTicks);
    const snap = world.snapshot();
    const g = snap.goal;
    const loadError = loadErrors.length ? loadErrors[0]!.message : null;
    const lost = (snap.failures ?? []).reduce((k, f) => k + f.drones.length, 0);
    const lostText = lost ? ` (${lost === 1 ? "1 drone" : `${lost} drones`} lost to failures)` : "";
    return {
      name: test.name,
      label: test.label ?? null,
      passed: outcome?.kind === "goal",
      reason: loadError ? `script failed to load: ${loadError}` : `${describeRun(outcome, g)}${lostText}`,
      outcome,
      ticks: snap.tick,
      checkpoint: g.checkpoint,
      checkpoints: g.checkpoints,
      checkpointTicks: g.checkpointTicks,
      moves: snap.stats.moves,
      ledTicks: snap.stats.ledTicks,
      energy: energyOf(snap.stats),
      lost,
      loadError,
      hash: hex32(world.hashState()),
    };
  } finally {
    world.dispose();
  }
}

export function verifySolution(opts: VerifyOptions): VerifyReport {
  const { level, source, tests, runtime } = opts;
  const results: TestResult[] = [];
  for (const [i, test] of tests.entries()) {
    const r = verifyTest(level, source, test, runtime);
    results.push(r);
    opts.onTest?.(r, i);
  }
  const passed = results.length > 0 && results.every((r) => r.passed);
  const size = codeSize(source);
  const scores: Scores | null = passed
    ? {
        codeSize: size,
        ticks: Math.max(...results.map((r) => r.ticks)),
        drones: droneCountRange(level, tests).max, // the biggest swarm, when tests differ in size
        energy: Math.max(...results.map((r) => r.energy)),
      }
    : null;
  return { passed, tests: results, scores, codeSize: size };
}
