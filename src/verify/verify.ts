// Headless verification ("Submit"): run a solution on every test seed of a
// level and score it. Pure and deterministic: the same level, source and seeds
// always give an identical report. Runs in a worker (see SimHost "verify") and
// in tests.

import { describeCheckpoints } from "../engine/goals";
import { hex32 } from "../engine/hash";
import { codeSize, energyOf, type Scores } from "../engine/scoring";
import type { CrashReport, GoalState, LevelConfig, RunOutcome } from "../engine/types";
import { World } from "../engine/world";
import type { LuaRuntime } from "../vm/types";

export interface SeedResult {
  seed: number;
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
  /** Script load error, if the program never started. */
  loadError: string | null;
  /** hashState() at the end, hex. */
  hash: string;
}

export interface VerifyReport {
  passed: boolean;
  seeds: SeedResult[];
  /** Scores are only awarded when every seed passes. */
  scores: Scores | null;
  /** Code size is reported even for failing solutions. */
  codeSize: number;
}

export interface VerifyOptions {
  level: LevelConfig;
  source: string;
  seeds: number[];
  runtime: LuaRuntime;
  /** Called after each seed (for progress reporting). */
  onSeed?: (r: SeedResult, index: number) => void;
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
      return `drone ${c.drones[0]} hit an obstacle at ${cells}`;
  }
}

export function describeRun(outcome: RunOutcome | null, goal: GoalState): string {
  const cp = goal.defined && goal.checkpoints > 1 ? `; reached ${describeCheckpoints(goal)}` : "";
  if (!outcome) return `did not finish${cp}`;
  switch (outcome.kind) {
    case "goal":
      return `goal at tick ${outcome.tick}`;
    case "timeout":
      return `time limit (${outcome.tick} ticks) reached${cp}`;
    case "crash":
      return `crash at tick ${outcome.tick}: ${outcome.crashes.map(crashText).join("; ")}${cp}`;
  }
}

export function verifySeed(level: LevelConfig, source: string, seed: number, runtime: LuaRuntime): SeedResult {
  const world = new World({ level, seed, runtime, source, chunkName: "drone" });
  try {
    const loadErrors = world.loadErrors();
    let outcome: RunOutcome | null = null;
    if (loadErrors.length === 0) outcome = world.run(level.maxTicks);
    const snap = world.snapshot();
    const g = snap.goal;
    const loadError = loadErrors.length ? loadErrors[0]!.message : null;
    return {
      seed,
      passed: outcome?.kind === "goal",
      reason: loadError ? `script failed to load: ${loadError}` : describeRun(outcome, g),
      outcome,
      ticks: snap.tick,
      checkpoint: g.checkpoint,
      checkpoints: g.checkpoints,
      checkpointTicks: g.checkpointTicks,
      moves: snap.stats.moves,
      ledTicks: snap.stats.ledTicks,
      energy: energyOf(snap.stats),
      loadError,
      hash: hex32(world.hashState()),
    };
  } finally {
    world.dispose();
  }
}

export function verifySolution(opts: VerifyOptions): VerifyReport {
  const { level, source, seeds, runtime } = opts;
  const results: SeedResult[] = [];
  for (const [i, seed] of seeds.entries()) {
    const r = verifySeed(level, source, seed, runtime);
    results.push(r);
    opts.onSeed?.(r, i);
  }
  const passed = results.length > 0 && results.every((r) => r.passed);
  const size = codeSize(source);
  const scores: Scores | null = passed
    ? {
        codeSize: size,
        ticks: Math.max(...results.map((r) => r.ticks)),
        drones: level.droneCount,
        energy: Math.max(...results.map((r) => r.energy)),
      }
    : null;
  return { passed, seeds: results, scores, codeSize: size };
}
