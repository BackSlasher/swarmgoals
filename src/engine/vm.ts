// Contract between the simulation engine and the drone VM layer.
//
// The engine owns the world and calls into one DroneVM per robot.
// The VM layer (src/jsvm/) owns the drone language (compiler, sandbox, budgets,
// memory accounting) and calls back into the engine through HostBridge while a
// drone's step() runs.
//
// Both sides must keep this deterministic: no Math.random, no wall-clock time,
// stable iteration order (e.g. neighbours sorted by id).

import type { SenseEntry } from "./types";
import type { RouteResult } from "./route";

/** Values that can cross between drone code and the host. Objects are plain
 *  (string keys) or arrays; nesting is allowed but the VM may cap depth/size. */
export type DroneValue =
  | undefined // the inspector shows it; broadcasts and plan data never carry it
  | null
  | boolean
  | number
  | string
  | DroneValue[]
  | { [key: string]: DroneValue };

export interface Neighbor {
  id: number;
  dx: number; // integer cell offset from the asking drone
  dy: number;
  dist: number; // integer Chebyshev distance
  /** That neighbour's broadcasts from the previous tick, key -> value. */
  data: { [key: string]: DroneValue };
  /** Whether it carries a shelf (levels whose robots have carrying()). */
  carrying?: boolean;
}

/** Thrown by a HostBridge method to raise a drone runtime error at the call site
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
  /** What is physically within sensor range (walls, pallets, the map edge), in a
   *  fixed order (see World.sense). Robots are never in it: neighbors() lists them. */
  sense(drone: number): SenseEntry[];
  /** route(x, y, avoid): first steps on a shortest way to (x, y), round the level's fixed
   *  obstacles and the cells in `avoid` (flat: x0, y0, x1, y1, ...). A read. See World.route. */
  route(drone: number, x: number, y: number, avoid: readonly number[]): RouteResult;
  /** Lift the resting shelf in the robot's cell: its action for the tick, like move(). */
  lift(drone: number): void;
  /** Put down the shelf it carries, in its cell: its action for the tick. */
  drop(drone: number): void;
  /** The name of the shelf it carries, or null. */
  carrying(drone: number): string | null;
  broadcast(drone: number, key: string, value: DroneValue): void;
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
  /** VM instructions per tick (the cost model in docs/jsvm.md). */
  instructionBudget: number;
  budgetMode: BudgetMode;
  /** Bytes of VM heap allowed for this drone's state (as the VM accounts it). */
  memoryCap: number;
}

export interface DroneErrorInfo {
  message: string; // includes a "chunkname:line:" prefix where the VM knows the line
  line: number | null;
  traceback?: string;
}

export type StepResult =
  | { status: "ok"; instructions: number } // step() returned
  | { status: "suspended"; instructions: number; line: number | null } // budget hit in "yield" mode
  | { status: "budget"; instructions: number; line: number | null } // budget hit in "abort" mode
  /** Debugger line pause (M2: carries the call depth and why it paused). */
  | { status: "paused"; instructions: number; line: number; depth: number; reason: PauseReason }
  | { status: "error"; instructions: number; error: DroneErrorInfo }
  | { status: "memory"; instructions: number; error: DroneErrorInfo } // memory cap hit; state is unusable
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
  /** Function name as the VM knows it ("step", "helper", "(anonymous)", "(top level)"). */
  name: string;
  /** "JS" for the player's code, "C" for a builtin implemented in the VM's prelude. */
  what: string;
  /** Current line in that frame, or -1 (C functions). */
  line: number;
}

/** A local variable or upvalue of a paused frame. Tables are shallow (nested tables read "{...}"). */
export interface LocalVar {
  frame: number;
  name: string;
  value: DroneValue;
  kind: "local" | "upvalue";
}

/** What evaluate() gave: the value (an inspector view), or why it failed. `undone`: the
 *  expression changed the drone's memory (e.g. a function it called did), and that was undone. */
export type EvalResult = { ok: true; value: DroneValue; undone?: true } | { ok: false; error: string };

export interface LoadResult {
  ok: boolean;
  error?: DroneErrorInfo;
}

export interface DroneVM {
  /** Compile and run the script's top level, then call init() if it is defined.
   *  The engine uses it only for VMs without compile()/setup(). */
  load(source: string, chunkName: string): LoadResult;
  /** Optional (debuggable setup): compile the script without running any of it.
   *  The engine then calls setup() before the first step(). */
  compile?(source: string, chunkName: string): LoadResult;
  /** Run (or resume) the setup phase: the top level, then init(). Each gets a
   *  full instruction budget, as with load(). Pauses for breakpoints and step
   *  commands exactly like step() ("paused"; call setup() again to go on); "ok"
   *  once setup has finished. Anything that would make load() fail (running out
   *  of budget, no step() function) is an "error" with load()'s message. */
  setup?(): StepResult;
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
   *  line, whatever the step mode. [] clears. Active in step() and setup(), never in load().
   *  The JS VM supports lines 1-8191. Setting breakpoints never allocates in
   *  the VM, so it cannot perturb the simulation. */
  setBreakpoints?(lines: readonly number[]): void;
  /** While step() is suspended (paused, or yielded on budget): the call stack, innermost first. [] otherwise. */
  getCallStack?(): StackFrame[];
  /** While step() is suspended: the locals (and upvalues) of every frame on the stack. [] otherwise.
   *  Like inspectGlobals, reading them never changes the drone's memory use. */
  getLocals?(): LocalVar[];
  /** While paused by the debugger: evaluate a JS expression as this drone, in the paused
   *  frame's scope (its locals and upvalues, the top-level variables, the script's functions).
   *  Read-only: actions are refused, and every change it makes to the drone's memory is undone,
   *  so the run goes on exactly as without it. Runs on its own instruction budget. */
  evaluate?(expr: string): EvalResult;
  /** The top-level `const` variables whose value is still what it was at the end of setup. */
  constantGlobals?(): string[];
  /** Take the level's plan() data. Called before load(), only for levels with a plan. */
  loadPlan(plan: DroneValue): void;
  /** Read-only view of the drone's globals defined by the script (primitives and shallow tables), for the inspector. */
  inspectGlobals(): { [name: string]: DroneValue };
  memoryUsed(): number;
  dispose(): void;
}

export interface DroneVMOptions {
  drone: number; // engine index passed back in HostBridge calls
  seed: number; // uint32 seed for this drone's math.random
  limits: VMLimits;
  host: HostBridge;
  /** The game built-ins this level's robots have (LevelConfig.api); a script naming
   *  another doesn't load. Omitted: all of them. */
  api?: readonly string[];
}

/** Opaque copy of a runtime's VM state (M2 rewind checkpoints). */
export interface RuntimeSnapshot {
  /** Memory it holds, for checkpoint budgeting. */
  readonly byteLength: number;
}

/** One DroneRuntime per world: owns what its drones share (compiled programs); creates many DroneVMs. */
export interface DroneRuntime {
  createDroneVM(opts: DroneVMOptions): DroneVM;
  /** Optional (M2 rewind): capture the state of every DroneVM this runtime hosts.
   *  Call only while no VM call is in progress. */
  snapshot?(): RuntimeSnapshot;
  /** Put every VM back into the state of `snapshot`. Valid only while exactly the
   *  same VMs exist as when it was taken (none created or disposed since);
   *  throws otherwise. Afterwards the VMs behave exactly as they did then. */
  restore?(snapshot: RuntimeSnapshot): void;
}
