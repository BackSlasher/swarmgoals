// Engine-side data types. Everything here is plain data (structured-cloneable),
// so level configs and snapshots can cross the worker boundary unchanged.

import type { LocalVar, DroneErrorInfo, DroneValue, EvalResult, PauseReason, StackFrame, VMLimits } from "./vm";

/** A grid cell on the horizontal plane: x grows to the right, y grows forward
 *  (away from the viewer). Integer coordinates. A `z` (altitude layer) may be added later;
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

/** What the robots are. "air" (Act 1's quadcopters, the default) or "ground"
 *  (Act 2's wheeled lifters). Today the two differ only in how they are drawn;
 *  later a ground robot that dies stays as a wreck (docs/levels-plan.md roadmap
 *  item 8), so a ground level may not schedule `failures` until wrecks exist. */
export type Chassis = "air" | "ground";

/** What sense() reports, one kind per cell. Three layers (docs/levels-plan.md
 *  roadmap item 10): fixtures never move ("wall", "station"; later chargers, the
 *  desk), objects stand on the floor ("pallet", and "shelf" for a resting shelf;
 *  a carried shelf is on a robot, not on the floor, and is never reported) and
 *  robots (never in sense(): neighbors() lists them). "edge" is a cell beyond the map. */
export type SenseKind = "wall" | "edge" | "pallet" | "shelf" | "station";

/** One sense() entry: what is at (x + dx, y + dy). */
export interface SenseEntry {
  kind: SenseKind;
  dx: number;
  dy: number;
  /** "shelf" entries only: the shelf's name. */
  name?: string;
}

/** A shelf (Act 2's object layer): it starts in its home cell, where every
 *  order for it must leave it. Robots drive under resting shelves, lift() the
 *  one above them and carry it. */
export interface ShelfConfig {
  /** Unique within the level: what orders, sense() and carrying() call it. */
  name: string;
  x: number;
  y: number;
}

/** A named order (LevelConfig.orders): bring the shelf to a station, let it
 *  stand there for `pick` ticks, and drop it back in its home cell. */
export interface OrderConfig {
  shelf: string;
  /** Tick ends the shelf must spend on a station in a row (default 1: being
   *  there at the end of one tick is enough). */
  pick?: number;
}

/** An order's progress (snapshots, the goal state). */
export interface OrderState {
  shelf: string;
  /** The shelf has stood on a station for the order's pick time. */
  picked: boolean;
  /** Picked, then dropped back in its home cell: the order is done (for good). */
  done: boolean;
  /** The tick it was done on, once done. */
  doneTick?: number;
}

/** What a runtime error in a drone's step() does. Memory deaths follow the
 *  same setting ("end": the run ends; otherwise the drone dies and the run goes on). */
export type OnError =
  /** Default, and what every campaign level uses (docs/design.md, "Robot deaths"):
   *  a runtime error or memory death caused by the player's code ends the run like a
   *  collision does, with a CrashReport of reason "error" or "memory". */
  | "end"
  /** Legacy (engine tests): the drone does nothing this tick (stays put); it runs again next tick. */
  | "skip"
  /** Legacy (engine tests): the drone stops permanently and remains in its cell as an obstacle. */
  | "fry";

/** Who caused a robot's death. Deaths caused by the player's code end the run;
 *  deaths caused by the level (scheduled failures today: LevelConfig.failures;
 *  later a turret or an empty battery) are a mechanic and the run continues
 *  (see World.kill). */
export type DeathCause = "code" | "level";

/** A level-caused failure (LevelConfig.failures): when it happens and who it takes.
 *  It happens at the start of its tick, before any drone runs: from then on the
 *  victims are gone. A quadcopter that fails vanishes: it leaves no wreck, frees
 *  its cell, says nothing more and is no longer in anyone's neighbors(). The run
 *  goes on; goal predicates ignore the dead. */
export interface FailureConfig {
  /** When, one of: at the start of tick `tick` (>= 1), ... */
  tick?: number;
  /** ... or `delay` ticks (>= 1) after checkpoint `afterCheckpoint` (1 = the
   *  goal's first keyframe) is reached. Never happens if the checkpoint isn't. */
  afterCheckpoint?: number;
  delay?: number;
  /** Who, one of: these drone ids, ... */
  drones?: number[];
  /** ... whichever live drones are in these cells at the time, ... */
  cells?: Cell[];
  /** ... or this many live drones whose LED is lit (not dark), picked from the
   *  test's seed (all of them if fewer are lit). */
  randomLit?: number;
  /** What happened, in the level's words, for the inspector and the timeline:
   *  "battery failure" reads "battery failure at tick 21". Default "failure". */
  cause?: string;
}

/** A failure that happened: the tick, the drones it took and where they were. */
export interface FailureEvent {
  tick: number;
  /** Ascending ids. */
  drones: number[];
  cells: Cell[];
  cause: string;
}

/** How a drone left the show when the level took it (a FailureEvent). */
export interface LostInfo {
  tick: number;
  cause: string;
}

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

export type RGB = [r: number, g: number, b: number];

/** One target pixel of a picture goal. */
export interface PictureCell {
  x: number;
  y: number;
  /** Colour the occupying drone's LED must show (within the picture's
   *  tolerance). Omitted: a colourless cell, filled by any LED (even dark);
   *  only the occupant matters. */
  color?: RGB;
  /** Assigned drone id: the cell counts only when this drone fills it (binding
   *  assignment). Omitted: any drone may fill the cell. */
  drone?: number;
}

/** One step of a sequence goal. Every keyframe is a checkpoint. */
export interface Keyframe {
  label?: string;
  /** Any predicate except another sequence. */
  predicate: GoalPredicate;
  /** Defaults to the goal's holdTicks. */
  holdTicks?: number;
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
  | { type: "inZone"; zone: Rect }
  /** Every target cell holds a live drone whose LED is within `tolerance` (per
   *  channel, default 40) of the cell's colour; a colourless cell (no `color`)
   *  takes any LED. A cell with a `drone` id counts
   *  only when that drone fills it; other cells may be filled by any drone.
   *  Every other live drone inside `frame` (default: the whole map) must be
   *  dark: every channel <= `darkMax` (default 16). */
  | { type: "picture"; cells: PictureCell[]; tolerance?: number; darkMax?: number; frame?: Rect }
  /** Every order of the run (LevelConfig.orders) is done: each shelf has stood
   *  on a station for its pick time and has then been dropped in its home cell. */
  | { type: "orders" }
  /** Keyframes met and held in order (see src/engine/goals.ts). */
  | { type: "sequence"; keyframes: Keyframe[] };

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
  /** Filled rectangles of obstacle cells (convenience). Obstacles and walls are
   *  the fixture layer: they never move, and sense() reports them as "wall". */
  walls?: Rect[];
  /** The object layer: pallets left on the floor (Act 2). An obstacle to every
   *  robot; sense() reports each as "pallet". Replaced per test (randomness step
   *  3: the pallets stand somewhere else in each test). A level whose robots lack
   *  sense() may not have pallets: collisions must be avoidable with local
   *  information. */
  pallets?: Cell[];
  /** The object layer: shelves (Act 2), each starting in its home cell.
   *  Unladen robots drive under resting shelves; a laden robot that moves into
   *  one crashes (an "obstacle" crash that hit a shelf). Replaced per test. */
  shelves?: ShelfConfig[];
  /** Fixtures: packing stations. A robot may drive onto one; a shelf carried
   *  onto it counts towards an order. A shelf can't be dropped there. */
  stations?: Cell[];
  /** Named orders for the "orders" goal. Replaced per test. */
  orders?: OrderConfig[];
  /** Default "air" (quadcopters). See Chassis. */
  chassis?: Chassis;
  /** sense()'s Chebyshev radius, an integer >= 2 (default 2): a robot sees every
   *  cell it could reach next tick, and the cells a neighbour could. */
  sensorRange?: number;
  droneCount: number;
  spawn: SpawnConfig;
  comm: CommConfig;
  moveMode: MoveMode;
  vm: VMLimits;
  /** Default "end": errors and memory deaths end the run. */
  onError?: OnError;
  maxTicks: number;
  goal?: GoalConfig;
  /** Read-only data every drone can read with plan() (a "show file"). Same for every drone. */
  plan?: DroneValue;
  /** Staggered boot: `boot[i]` is the tick on which drone i (by id; with a fixed
   *  spawn, the drone on `spawn.cells[i]`) boots: its top-level code runs then,
   *  just before its first step(). Omitted, or 1: before tick 1, as usual. Until
   *  it boots a drone sits in its cell, dark, runs no code and sends nothing; it
   *  is listed in neighbors() with empty `data`. One entry per drone, integers >= 1. */
  boot?: number[];
  /** Level-caused failures, replaced per test like `boot` (see FailureConfig). */
  failures?: FailureConfig[];
  /** The game built-ins the level's robots have (src/engine/api.ts GAME_API:
   *  "id", "pos", "move", "neighbors", "random", ...). A script naming one that
   *  isn't listed doesn't load ("`random()` isn't available yet: it arrives in
   *  1-7 Right of way"). Language built-ins (Math, Object, JSON, ...) are never gated.
   *  Omitted: every game built-in (the sandbox). */
  api?: string[];
}

export type CrashReason =
  | "contest" // two or more drones targeted the same cell
  | "obstacle" // moved into an obstacle
  | "edge" // moved off the map
  | "swap" // two drones swapped cells
  | "blocked" // moved into a cell whose occupant stayed put (possibly via a chain)
  | "error" // the drone's code raised a runtime error (onError "end")
  | "memory"; // the drone's code hit the memory cap (onError "end")

/** Collisions, errors and memory deaths caused by the player's code all end the
 *  run as a "crash" outcome; the reason tells them apart. */
export interface CrashReport {
  tick: number;
  /** Drone ids involved, ascending. For "blocked": [mover, occupant] (in that order). */
  drones: number[];
  /** Cells involved: the contested/target cell(s); for "swap" both start cells;
   *  for "error" and "memory" the drone's cell. */
  cells: Cell[];
  reason: CrashReason;
  /** "obstacle": present when the robot hit a pallet, or (carrying a shelf) a
   *  resting shelf: the object layer, rather than a wall. */
  hit?: "pallet" | "shelf";
  /** "error" and "memory": the VM's message (with its "chunk:line:" prefix) and the source line. */
  message?: string;
  line?: number | null;
}

export type RunOutcome =
  | { kind: "crash"; tick: number; crashes: CrashReport[] }
  | { kind: "goal"; tick: number }
  | { kind: "timeout"; tick: number };

/** "lost": the level took the drone out of the show (LevelConfig.failures); not an error. */
export type DroneEventKind = "load" | "error" | "budget" | "suspended" | "memory" | "dead" | "lost";

export interface DroneEvent {
  tick: number;
  kind: DroneEventKind;
  message: string;
  line: number | null;
}

/** A move()/stop() call in a tick that a later move()/stop() in the same tick replaced
 *  ("the last move() in a tick wins"). Kept per drone until a newer one happens. */
export interface MoveOverride {
  tick: number;
  /** The replaced call: its line and what it asked for. */
  line: number | null;
  dx: number;
  dy: number;
  /** The call that replaced it; `stop` is true for stop(). */
  byLine: number | null;
  byDx: number;
  byDy: number;
  byStop: boolean;
  /** Present when the replaced call, or the one that replaced it, was lift() or
   *  drop(): the robot's action for the tick, like a move. */
  act?: "lift" | "drop";
  byAct?: "lift" | "drop";
}

export interface LogLine {
  tick: number;
  text: string;
}

export interface GoalState {
  defined: boolean;
  /** The current keyframe's predicate held on the last tick. */
  met: boolean;
  heldFor: number;
  /** Hold needed by the current keyframe. */
  holdTicks: number;
  /** Checkpoints (keyframes) completed so far, and in total. A plain goal has 1. */
  checkpoint: number;
  checkpoints: number;
  /** Tick on which each completed checkpoint was reached. */
  checkpointTicks: number[];
  /** Index (0-based) of the keyframe being worked on, or the last one once done. */
  keyframe: number;
  label: string | null;
  /** Target pixels of the current keyframe if it is a picture (for ghost drawing). */
  targets: PictureCell[] | null;
  frame: Rect | null;
  /** Picture keyframes, as of the last evaluation: target cells filled correctly
   *  (right drone, right colour where the cell has one) out of targets.length. */
  filled?: number;
  /** Assigned cells held by the wrong drone, as of the last evaluation (at most 16). */
  wrongDrone?: WrongDrone[];
  /** "orders" keyframes: every order's progress, as of the last evaluation. */
  orders?: OrderState[];
}

/** An assigned picture cell occupied by a live drone that is not the one it wants. */
export interface WrongDrone {
  x: number;
  y: number;
  /** The drone the cell wants. */
  want: number;
  /** The drone that is there. */
  have: number;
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
  /** Present (true) while the drone has not booted yet (LevelConfig.boot). */
  booting?: true;
  /** Present once the level took it out of the show (LevelConfig.failures): it
   *  has vanished; x and y are where it was. alive is false. */
  lost?: LostInfo;
  lastError: DroneEvent | null;
  /** The drone's latest replaced move()/stop(), if any (see MoveOverride). */
  lastOverride?: MoveOverride | null;
  /** The name of the shelf it carries, when it carries one. */
  carrying?: string;
}

/** A shelf in a snapshot: where it is, where it lives, and who carries it. */
export interface ShelfSnapshot {
  name: string;
  x: number;
  y: number;
  /** Its home cell. */
  hx: number;
  hy: number;
  /** The carrier's id, or null while it rests on the floor. */
  carriedBy: number | null;
}

export interface WorldSnapshot {
  tick: number;
  width: number;
  height: number;
  /** Flattened obstacle (fixture) cells: [x0, y0, x1, y1, ...]. */
  obstacles: number[];
  /** Flattened pallet cells (the object layer), when the level has any. */
  pallets?: number[];
  /** Present for ground robots (LevelConfig.chassis "ground"); absent means "air". */
  chassis?: "ground";
  /** sense()'s range, when the level's robots have sense(). */
  sensorRange?: number;
  /** Shelves (the object layer), when the level has any. */
  shelves?: ShelfSnapshot[];
  /** Flattened station cells (fixtures), when the level has any. */
  stations?: number[];
  /** Every order's progress, when the level has orders. */
  orders?: OrderState[];
  drones: DroneSnapshot[];
  /** Flattened id pairs [a0, b0, a1, b1, ...], a < b, in range. */
  links: number[];
  linksTruncated: boolean;
  /** The level's comm range (Chebyshev radius): neighbors() sees drones within it. */
  commRange: number;
  crash: CrashReport[] | null;
  outcome: RunOutcome | null;
  goal: GoalState;
  stats: WorldStats;
  /** Level-caused failures so far, in order (present when the level schedules any). */
  failures?: FailureEvent[];
}

export interface WorldStats {
  errors: number;
  budgetEvents: number;
  memoryDeaths: number;
  fried: number;
  /** Cells moved by all drones so far (energy). */
  moves: number;
  /** Drone-ticks with the LED not fully off, counted at the end of each tick (energy). */
  ledTicks: number;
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
  /** Staggered boot: the tick the drone boots on (present when it is later than 1). */
  bootTick?: number;
  /** True while it has not booted yet: it runs no code until bootTick. */
  booting?: boolean;
  /** Present once the level took it out of the show (LevelConfig.failures). */
  lost?: LostInfo;
  /** What sense() returns for it now, when the level's robots have sense(). */
  sensed?: SenseEntry[];
  /** What carrying() returns for it now, when the level's robots have carrying(). */
  carrying?: string | null;
  lastError: DroneEvent | null;
  events: DroneEvent[];
  log: LogLine[];
  globals: { [name: string]: DroneValue };
  /** Top-level consts still as they were at the end of setup (the inspector folds them away). */
  constants?: string[];
  memoryUsed: number;
  instructionsLastTick: number;
  broadcasts: { [key: string]: DroneValue };
  /** M2 debugger extras. Present while step() is suspended (debugger pause or budget yield). */
  callStack?: StackFrame[];
  locals?: LocalVar[];
  /** Mid-tick only: the move this drone has declared so far in the tick being simulated
   *  (null if it has not run yet this tick). */
  tickIntent?: { dx: number; dy: number } | null;
  /** Set when the simulation is paused at this drone. */
  paused?: PauseInfo | null;
  /** Where this drone's last completed step() ended its work (null before its first tick). */
  lastEnd: StepEnd | null;
  /** While paused at this drone: the pinned watch expressions, evaluated (SimHost fills it). */
  watches?: { expr: string; result: EvalResult }[];
}

/** Where a drone's step() ended its work in a tick: the line of its last
 *  host-API call ("call"; line null = it made none), or the line it errored
 *  or ran out of budget at. */
export interface StepEnd {
  tick: number;
  kind: "call" | "error" | "budget";
  line: number | null;
  /** "call": the API function, e.g. "move". */
  fn?: string;
}

/** Where the simulation is paused mid-tick (M2 debugger). */
export interface PauseInfo {
  /** The tick being simulated (completed ticks + 1); 0 = the setup phase before
   *  tick 1, where every drone runs its top-level code (and init()). */
  tick: number;
  droneId: number;
  line: number;
  /** Call depth of the paused frame; 1 = step() (or the top level, in setup). */
  depth: number;
  reason: PauseReason;
  /** Instructions this drone has used so far this tick. */
  instructions: number;
  /** Present (true) for a pause in the top-level code of a drone booting late
   *  (LevelConfig.boot): its setup runs in its boot tick, just before its first step(). */
  booting?: true;
}

export type { DroneErrorInfo, EvalResult };
