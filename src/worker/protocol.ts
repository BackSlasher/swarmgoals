// Typed message protocol between the UI (main thread) and the simulation worker.
// Every message carries `v: PROTOCOL_VERSION`; receivers reject other versions.

import type { DroneInspect, LevelConfig, RunOutcome, WorldSnapshot } from "../engine/types";
import type { SeedResult, VerifyReport } from "../verify/verify";

export const PROTOCOL_VERSION = 1;

export type RuntimeKind = "mock" | "lua";

export type RunState = "idle" | "running" | "paused" | "ended";

// ---------------------------------------------------------------- UI -> worker

export type ToWorker =
  | {
      v: number;
      type: "load";
      level: LevelConfig;
      /** Lua source, or "mock:<program>" for the mock runtime. */
      source: string;
      seed: number;
      runtime: RuntimeKind;
    }
  | { v: number; type: "run" }
  | { v: number; type: "pause" }
  /** Advance exactly one tick (pauses first if running). */
  | { v: number; type: "step" }
  /** Rebuild the world from the last load (same level, source and seed). */
  | { v: number; type: "reset" }
  | { v: number; type: "setSpeed"; ticksPerSecond: number }
  | { v: number; type: "inspect"; droneId: number | null }
  /** Submit: run `source` headlessly on every seed and score it. Answered with
   *  verifyProgress (one per seed) and then verifyResult. Blocks the worker while
   *  it runs, so the UI sends it to a second worker, not the one doing the live run. */
  | { v: number; type: "verify"; requestId: number; level: LevelConfig; source: string; seeds: number[] };

// ---------------------------------------------------------------- worker -> UI

export type FromWorker =
  | {
      v: number;
      type: "ready";
      runtime: RuntimeKind;
      droneCount: number;
      seed: number;
      /** Script errors at load time (one entry per drone that failed; usually all share one message). */
      loadErrors: { id: number; message: string }[];
    }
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
  | { v: number; type: "runEnded"; outcome: RunOutcome }
  | { v: number; type: "verifyProgress"; requestId: number; index: number; total: number; result: SeedResult }
  | { v: number; type: "verifyResult"; requestId: number; report: VerifyReport }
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

/** Runtime the UI selects on startup. Lives here (not in runtime.ts) so the main thread doesn't bundle the wasm. */
export const DEFAULT_RUNTIME: RuntimeKind = "lua";
