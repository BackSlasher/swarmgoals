// Typed message protocol between the UI (main thread) and the simulation worker.
// Every message carries `v: PROTOCOL_VERSION`; receivers reject other versions.

import type { DroneInspect, EvalResult, LevelConfig, PauseInfo, RunOutcome, WorldSnapshot } from "../engine/types";
import type { TestCase } from "../engine/testcase";
import type { Breakpoint } from "../engine/breakpoints";
import type { TestResult, VerifyReport } from "../verify/verify";

/** v3: test cases replace seeds in load, ready and verify.
 *  v4: errors and memory deaths end the run: crash outcomes may carry reasons
 *  "error" and "memory" (with message and line); picture goal states carry
 *  assigned cells (`drone`), `filled` and `wrongDrone`.
 *  v6: debugger eval ("eval" / "evalResult") and watches ("setWatches", DroneInspect.watches). */
export const PROTOCOL_VERSION = 6;

/** "js": the drone JS subset interpreter (src/jsvm/), the only real runtime;
 *  "mock": scripted TypeScript programs for engine tests and ?dev. */
export type RuntimeKind = "mock" | "js";

/** "break": paused mid-tick at a drone's source line by the debugger (see debugPaused). */
export type RunState = "idle" | "running" | "paused" | "break" | "ended";

/** Debugger commands (M2). continue = run to the next breakpoint (or until "pause"). */
export type DebugAction = "continue" | "stepInto" | "stepOver" | "stepOut";

// ---------------------------------------------------------------- UI -> worker

export type ToWorker =
  | {
      v: number;
      type: "load";
      level: LevelConfig;
      /** Drone source (JS), or "mock:<program>" for the mock runtime. */
      source: string;
      /** The test case to run (its spawn override and internal seed are applied by the worker). */
      test: TestCase;
      runtime: RuntimeKind;
    }
  | { v: number; type: "run" }
  | { v: number; type: "pause" }
  /** Advance exactly one tick (pauses first if running). */
  | { v: number; type: "step" }
  /** Rebuild the world from the last load (same level, source and test). */
  | { v: number; type: "reset" }
  | { v: number; type: "setSpeed"; ticksPerSecond: number }
  | { v: number; type: "inspect"; droneId: number | null }
  /** Submit: run `source` headlessly on every test case and score it. Answered with
   *  verifyProgress (one per test) and then verifyResult. Blocks the worker while
   *  it runs, so the UI sends it to a second worker, not the one doing the live run. */
  | { v: number; type: "verify"; requestId: number; level: LevelConfig; source: string; tests: TestCase[]; runtime?: RuntimeKind }
  // ---- M2 debugger
  /** Breakpoints (kept across load/reset/rewind): a source line for every drone, or
   *  `{ line, drone }` for that drone only. */
  | { v: number; type: "setBreakpoints"; lines: Breakpoint[] }
  /** Step or continue. Outside a mid-tick pause, the step actions pause drone
   *  `droneId` (default: the first live drone) at its first line next tick. */
  | { v: number; type: "debug"; action: DebugAction; droneId?: number | null }
  /** Go to the state after `tick` ticks (0 = initial state): restores a checkpoint and re-simulates. */
  | { v: number; type: "rewind"; tick: number }
  /** Evaluate `expr` as drone `droneId`, paused (read-only: the run goes on as without it). */
  | { v: number; type: "eval"; requestId: number; droneId: number; expr: string }
  /** Watch expressions (kept across load/reset): evaluated into DroneInspect.watches while the inspected drone is paused. */
  | { v: number; type: "setWatches"; exprs: string[] };

// ---------------------------------------------------------------- worker -> UI

export type FromWorker =
  | {
      v: number;
      type: "ready";
      runtime: RuntimeKind;
      droneCount: number;
      /** Name of the test case that was loaded. */
      test: string;
      /** Script errors at load time (one entry per drone that failed; usually all share one message).
       *  If setup (the top-level code) paused at a breakpoint, only those found so far: the rest come as "setupErrors". */
      loadErrors: { id: number; message: string }[];
    }
  /** The setup phase (every drone's top-level code and init()), resumed after a pause,
   *  finished with new load errors: the full list. Precedes the snapshot. */
  | { v: number; type: "setupErrors"; loadErrors: { id: number; message: string }[] }
  | {
      v: number;
      type: "snapshot";
      snapshot: WorldSnapshot;
      state: RunState;
      /** Ticks per second the loop is currently paced at. */
      ticksPerSecond: number;
      /** hashState() of this snapshot (hex), for determinism checks in the UI. */
      hash: string;
    }
  | { v: number; type: "inspectResult"; drone: DroneInspect | null }
  | { v: number; type: "evalResult"; requestId: number; droneId: number; expr: string; result: EvalResult }
  | { v: number; type: "runEnded"; outcome: RunOutcome }
  | { v: number; type: "verifyProgress"; requestId: number; index: number; total: number; result: TestResult }
  | { v: number; type: "verifyResult"; requestId: number; report: VerifyReport }
  // ---- M2 debugger
  /** The simulation paused mid-tick (state "break"); follows the snapshot. */
  | { v: number; type: "debugPaused"; pause: PauseInfo }
  /** A rewind finished: now at `tick`; `resimulated` ticks were re-run in `ms`, starting
   *  from the checkpoint at `checkpointTick` (0 = rebuilt from scratch; null = ran on from the current state). */
  | { v: number; type: "rewound"; tick: number; fromTick: number; resimulated: number; ms: number; checkpointTick: number | null; checkpoints: number }
  | { v: number; type: "error"; message: string };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type ToWorkerBody = DistributiveOmit<ToWorker, "v">;
export type FromWorkerBody = DistributiveOmit<FromWorker, "v">;

export function toWorker(body: ToWorkerBody): ToWorker {
  return { v: PROTOCOL_VERSION, ...body } as ToWorker;
}

export function fromWorker(body: FromWorkerBody): FromWorker {
  return { v: PROTOCOL_VERSION, ...body } as FromWorker;
}

/** Runtime the UI selects on startup. Lives here (not in runtime.ts) so the main thread doesn't bundle the VM. */
export const DEFAULT_RUNTIME: RuntimeKind = "js";
