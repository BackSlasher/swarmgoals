// Contract between the simulation engine and the Lua VM layer.
//
// The engine owns the world and calls into one DroneVM per robot.
// The VM layer owns Lua (wasm build, sandbox, budgets, marshalling) and calls
// back into the engine through HostBridge while a drone's step() runs.
//
// Both sides must keep this deterministic: no Math.random, no wall-clock time,
// stable iteration order (e.g. neighbours sorted by id).

/** Values that can cross between Lua and the host. Tables are plain objects
 *  (string keys) or arrays; nesting is allowed but the VM may cap depth/size. */
export type LuaValue =
  | null // nil
  | boolean
  | number
  | string
  | LuaValue[]
  | { [key: string]: LuaValue };

export interface Neighbor {
  id: number;
  dx: number; // integer cell offset from the asking drone
  dy: number;
  dist: number; // integer Chebyshev distance
  /** That neighbour's broadcasts from the previous tick, key -> value. */
  data: { [key: string]: LuaValue };
}

/** Thrown by a HostBridge method to raise a Lua error at the call site
 *  (e.g. "diagonal moves are not allowed in this level"). */
export class HostError extends Error {}

/** Engine-side implementation of the drone API. `drone` is the engine's index
 *  for the drone currently running, as given to createDroneVM. */
export interface HostBridge {
  id(drone: number): number;
  pos(drone: number): [x: number, y: number];
  move(drone: number, dx: number, dy: number): void;
  stop(drone: number): void;
  neighbors(drone: number): Neighbor[];
  broadcast(drone: number, key: string, value: LuaValue): void;
  light(drone: number, r: number, g: number, b: number): void;
  status(drone: number, label: string): void;
  log(drone: number, text: string): void;
}

export type BudgetMode =
  /** Abort step() with an error when the budget runs out; next tick starts a fresh step(). */
  | "abort"
  /** Suspend step() mid-execution; the next step() call resumes it with a fresh budget. */
  | "yield";

export interface VMLimits {
  /** Lua VM instructions per tick (approximate granularity: the count hook interval). */
  instructionBudget: number;
  budgetMode: BudgetMode;
  /** Bytes of Lua heap allowed for this drone's state. */
  memoryCap: number;
}

export interface LuaErrorInfo {
  message: string; // includes "chunkname:line:" prefix where Lua provides it
  line: number | null;
  traceback?: string;
}

export type StepResult =
  | { status: "ok"; instructions: number } // step() returned
  | { status: "suspended"; instructions: number; line: number | null } // budget hit in "yield" mode
  | { status: "budget"; instructions: number; line: number | null } // budget hit in "abort" mode
  | { status: "paused"; instructions: number; line: number } // debugger line pause
  | { status: "error"; instructions: number; error: LuaErrorInfo }
  | { status: "memory"; instructions: number; error: LuaErrorInfo } // memory cap hit; state is unusable
  | { status: "dead" }; // VM was killed earlier (memory) and will not run again

export interface LoadResult {
  ok: boolean;
  error?: LuaErrorInfo;
}

export interface DroneVM {
  /** Compile and run the script's top level, then call init() if it is defined. */
  load(source: string, chunkName: string): LoadResult;
  /** Run (or resume) step() for one tick. */
  step(): StepResult;
  /** Debugger: when true, step() returns "paused" before each new source line;
   *  calling step() again continues to the next line. Off by default. */
  setLinePause(on: boolean): void;
  /** Read-only view of the drone's globals defined by the script (primitives and shallow tables), for the inspector. */
  inspectGlobals(): { [name: string]: LuaValue };
  memoryUsed(): number;
  dispose(): void;
}

export interface DroneVMOptions {
  drone: number; // engine index passed back in HostBridge calls
  seed: number; // uint32 seed for this drone's math.random
  limits: VMLimits;
  host: HostBridge;
}

/** One LuaRuntime per worker: owns the wasm module; creates many DroneVMs. */
export interface LuaRuntime {
  createDroneVM(opts: DroneVMOptions): DroneVM;
}

/** Implemented by src/vm/index.ts. Works in browsers, workers and Node (for tests/benchmarks). */
export type LoadLuaRuntime = () => Promise<LuaRuntime>;
