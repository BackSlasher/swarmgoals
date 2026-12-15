// Engine-side data types. Everything here is plain data (structured-cloneable),
// so level configs and snapshots can cross the worker boundary unchanged.

import type { LocalVar, LuaErrorInfo, LuaValue, PauseReason, StackFrame, VMLimits } from "../vm/types";

/** A grid cell. Integer coordinates. A `z` (altitude layer) will be added later;
 *  all cell <-> index maths goes through src/engine/grid.ts so that is one change. */
export interface Cell {
  x: number;
  y: number;
}

/** Axis-aligned rectangle of cells: x..x+w-1, y..y+h-1. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type SpawnConfig =
  | { mode: "fixed"; cells: Cell[] }
  | {
      mode: "random_in_zone";
      zones: Rect[];
      /** Redraw (deterministically) until every drone can reach every other through comm range. */
      connected?: boolean;
    };

export type MoveMode = "4way" | "8way";

export type OnError =
  /** The drone does nothing this tick (stays put); it runs again next tick. */
  | "skip"
  /** The drone stops permanently and remains in its cell as an obstacle. */
  | "fry";

export interface CommConfig {
  /** Chebyshev radius, integer >= 2. */
  range: number;
  /** Ticks between broadcast() and delivery. Only 1 is supported for now. */
  latency: number;
  /** Max broadcast key length in characters (default 32). */
  maxKeyLength?: number;
  /** Max broadcast value size as UTF-8 JSON bytes (default 256). */
  maxValueBytes?: number;
  /** Max distinct keys a drone may broadcast per tick (default 16). */
  maxKeys?: number;
}

/** Built-in goal predicates (data, so they can be sent to the worker). */
export type GoalPredicate =
  /** Every non-fried drone fits inside a size x size box. */
  | { type: "cluster"; size: number }
  /** The comm graph over non-fried drones is connected. */
  | { type: "connected" }
  /** Every non-fried drone shows the same LED colour (e.g. synchronised blinking). */
  | { type: "ledUniform" }
  /** Every non-fried drone is inside the zone. */
  | { type: "inZone"; zone: Rect };

export interface GoalConfig {
  predicate: GoalPredicate;
  /** The predicate must hold for this many consecutive ticks. >= 1. */
  holdTicks: number;
}

export interface LevelConfig {
  name?: string;
  width: number;
  height: number;
  obstacles?: Cell[];
  /** Filled rectangles of obstacle cells (convenience). */
  walls?: Rect[];
  droneCount: number;
  spawn: SpawnConfig;
  comm: CommConfig;
  moveMode: MoveMode;
  vm: VMLimits;
  onError: OnError;
  maxTicks: number;
  goal?: GoalConfig;
}

export type CrashReason =
  | "contest" // two or more drones targeted the same cell
  | "obstacle" // moved into an obstacle
  | "edge" // moved off the map
  | "swap" // two drones swapped cells
  | "blocked"; // moved into a cell whose occupant stayed put (possibly via a chain)

export interface CrashReport {
  tick: number;
  /** Drone ids involved, ascending. For "blocked": [mover, occupant] (in that order). */
  drones: number[];
  /** Cells involved: the contested/target cell(s); for "swap" both start cells. */
  cells: Cell[];
  reason: CrashReason;
}

export type RunOutcome =
  | { kind: "crash"; tick: number; crashes: CrashReport[] }
  | { kind: "goal"; tick: number }
  | { kind: "timeout"; tick: number };

export type DroneEventKind = "load" | "error" | "budget" | "suspended" | "memory" | "dead";

export interface DroneEvent {
  tick: number;
  kind: DroneEventKind;
  message: string;
  line: number | null;
}

export interface LogLine {
  tick: number;
  text: string;
}

export interface GoalState {
  defined: boolean;
  met: boolean;
  heldFor: number;
  holdTicks: number;
}

export interface DroneSnapshot {
  id: number;
  x: number;
  y: number;
  /** Move actually applied this tick (0,0 if none). */
  mdx: number;
  mdy: number;
  /** Intent declared this tick (even if it crashed). */
  idx: number;
  idy: number;
  led: [number, number, number];
  status: string;
  alive: boolean; // false once fried (or memory-dead)
  lastError: DroneEvent | null;
}

export interface WorldSnapshot {
  tick: number;
  width: number;
  height: number;
  /** Flattened obstacle cells: [x0, y0, x1, y1, ...]. */
  obstacles: number[];
  drones: DroneSnapshot[];
  /** Flattened id pairs [a0, b0, a1, b1, ...], a < b, in range. */
  links: number[];
  linksTruncated: boolean;
  crash: CrashReport[] | null;
  outcome: RunOutcome | null;
  goal: GoalState;
  stats: { errors: number; budgetEvents: number; memoryDeaths: number; fried: number };
}

export interface DroneInspect {
  id: number;
  x: number;
  y: number;
  status: string;
  led: [number, number, number];
  alive: boolean;
  intent: { dx: number; dy: number };
  /** "suspended" means step() is mid-execution (yield budget mode). */
  vmState: "idle" | "suspended" | "fried" | "dead";
  lastError: DroneEvent | null;
  events: DroneEvent[];
  log: LogLine[];
  globals: { [name: string]: LuaValue };
  memoryUsed: number;
  instructionsLastTick: number;
  broadcasts: { [key: string]: LuaValue };
  /** M2 debugger extras. Present while step() is suspended (debugger pause or budget yield). */
  callStack?: StackFrame[];
  locals?: LocalVar[];
  /** Mid-tick only: the move this drone has declared so far in the tick being simulated
   *  (null if it has not run yet this tick). */
  tickIntent?: { dx: number; dy: number } | null;
  /** Set when the simulation is paused at this drone. */
  paused?: PauseInfo | null;
}

/** Where the simulation is paused mid-tick (M2 debugger). */
export interface PauseInfo {
  /** The tick being simulated (completed ticks + 1). */
  tick: number;
  droneId: number;
  line: number;
  /** Call depth of the paused frame; 1 = step(). */
  depth: number;
  reason: PauseReason;
  /** Instructions this drone has used so far this tick. */
  instructions: number;
}

export type { LuaErrorInfo };
