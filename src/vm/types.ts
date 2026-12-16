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
  /** Optional: called just before every host-API call with the player's source
   *  line making it (null if unknown) and the API function's name. Lets the
   *  engine report where a drone's step() last did something. Must not throw. */
  callSite?(drone: number, line: number | null, fn: string): void;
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
  /** Debugger line pause (M2: carries the call depth and why it paused). */
  | { status: "paused"; instructions: number; line: number; depth: number; reason: PauseReason }
  | { status: "error"; instructions: number; error: LuaErrorInfo }
  | { status: "memory"; instructions: number; error: LuaErrorInfo } // memory cap hit; state is unusable
  | { status: "dead" }; // VM was killed earlier (memory) and will not run again

/** Why a drone paused: a step command (setStepMode) or a breakpoint line. */
export type PauseReason = "step" | "breakpoint";

/** Debugger single-stepping, relative to the frame the drone is paused in:
 *  - "into": pause before the next line that runs, in any function;
 *  - "over": pause at the next line in this frame or a caller (depth <= current);
 *  - "out":  pause at the next line in a caller (depth < current);
 *  - "none": run on; only breakpoints pause. */
export type StepMode = "none" | "into" | "over" | "out";

/** One frame of a paused drone's call stack. frame 0 is the innermost (the paused function). */
export interface StackFrame {
  frame: number;
  /** Function name as Lua knows it ("step", "helper", "?" if unknown, "(top level)"). */
  name: string;
  /** "Lua", "C" or "main" (lua_Debug.what). */
  what: string;
  /** Current line in that frame, or -1 (C functions). */
  line: number;
}

/** A local variable or upvalue of a paused frame. Tables are shallow (nested tables read "{...}"). */
export interface LocalVar {
  frame: number;
  name: string;
  value: LuaValue;
  kind: "local" | "upvalue";
}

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
   *  calling step() again continues to the next line. Off by default.
   *  Equivalent to setStepMode(on ? "into" : "none"). */
  setLinePause(on: boolean): void;

  // ---- M2 debugger additions. Optional so that other DroneVM implementations
  // (mocks) stay valid; a VM without them simply never pauses.

  /** Set the step mode used from the next step() call on. "over"/"out" are
   *  relative to the frame the drone is paused in now (or step() itself if it
   *  is not paused). The mode persists until changed. */
  setStepMode?(mode: StepMode): void;
  /** Replace the breakpoint set (source line numbers of the loaded chunk).
   *  step() returns "paused" (reason "breakpoint") before running such a
   *  line, whatever the step mode. [] clears. Not active during load()/init().
   *  The Lua VM supports lines 1-8191. Setting breakpoints never allocates in
   *  the VM, so it cannot perturb the simulation. */
  setBreakpoints?(lines: readonly number[]): void;
  /** While step() is suspended (paused, or yielded on budget): the call stack, innermost first. [] otherwise. */
  getCallStack?(): StackFrame[];
  /** While step() is suspended: the locals (and upvalues) of every frame on the stack. [] otherwise.
   *  Like inspectGlobals, reading them never changes the drone's memory use. */
  getLocals?(): LocalVar[];
  /** Optional (JS runtime spike): take plan() data directly instead of a
   *  generated Lua prelude chunk. Called before load(). */
  loadPlan?(plan: LuaValue): void;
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

/** Opaque copy of a runtime's VM state (M2 rewind checkpoints). */
export interface RuntimeSnapshot {
  /** Memory it holds, for checkpoint budgeting. */
  readonly byteLength: number;
}

/** One LuaRuntime per worker: owns the wasm module; creates many DroneVMs. */
export interface LuaRuntime {
  createDroneVM(opts: DroneVMOptions): DroneVM;
  /** Optional (M2 rewind): capture the state of every DroneVM this runtime hosts.
   *  Call only while no VM call is in progress. */
  snapshot?(): RuntimeSnapshot;
  /** Put every VM back into the state of `snapshot`. Valid only while exactly the
   *  same VMs exist as when it was taken (none created or disposed since);
   *  throws otherwise. Afterwards the VMs behave exactly as they did then. */
  restore?(snapshot: RuntimeSnapshot): void;
}

/** Implemented by src/vm/index.ts. Works in browsers, workers and Node (for tests/benchmarks). */
export type LoadLuaRuntime = () => Promise<LuaRuntime>;
