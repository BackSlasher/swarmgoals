// The simulation world. Pure TypeScript: no DOM, no worker globals, no clocks,
// no Math.random. Drone index i has id i (ids are 0-based: 0..n-1) and is always
// processed in index order.

import { HostError } from "./vm";
import { type Breakpoint, breakpointLinesFor, normalizeBreakpoints } from "./breakpoints";
import type { DroneVM, HostBridge, DroneRuntime, DroneValue, EvalResult, Neighbor, RuntimeSnapshot, StepMode, StepResult } from "./vm";
import { GoalTracker, type GoalView, isDark, noGoalState } from "./goals";
import { Fnv1a } from "./hash";
import { CELL_PALLET, CELL_WALL, type NormalizedLevel, normalizeLevel, placeSpawns } from "./level";
import { Xoshiro128ss } from "./prng";
import { resolveMoves } from "./resolve";
import { type RouteResult, routeSteps } from "./route";
import { SpatialHash } from "./spatial";
import type {
  MoveOverride,
  Cell,
  CrashReport,
  DeathCause,
  DroneEvent,
  DroneEventKind,
  DroneInspect,
  DroneSnapshot,
  FailureEvent,
  GoalState,
  LevelConfig,
  LogLine,
  LostInfo,
  OrderState,
  PauseInfo,
  RGB,
  RunOutcome,
  SenseEntry,
  ShelfSnapshot,
  StepEnd,
  WorldSnapshot,
} from "./types";

/** A broken engine invariant (a carried shelf not on its carrier, say): a bug in
 *  the game, never the player's fault. It is thrown out of the tick, loudly: the
 *  worker reports it as an engine error, and content tests fail. */
export class EngineInvariantError extends Error {
  constructor(message: string) {
    super(`internal engine error (a bug in the game, not in your code): ${message}`);
    this.name = "EngineInvariantError";
  }
}

/** A shelf (the object layer): where it is, its home, and who carries it. */
interface Shelf {
  name: string;
  x: number;
  y: number;
  hx: number;
  hy: number;
  /** Index of the carrying drone, or -1 while it rests on the floor. */
  carriedBy: number;
}

/** An order and the bookkeeping behind its OrderState. */
interface Order extends OrderState {
  pick: number;
  /** Index into World.shelves. */
  shelfIndex: number;
  /** Consecutive tick ends the shelf has spent on a station. */
  onStation: number;
}

/** The robot's action for the tick besides moving (lift() and drop() replace a move). */
const ACT_NONE = 0;
const ACT_LIFT = 1;
const ACT_DROP = 2;

/** Result of World.advance()/resume(): the tick ended, or a drone paused mid-tick. */
export type AdvanceResult = { kind: "tick"; outcome: RunOutcome | null } | { kind: "paused"; pause: PauseInfo };

/** A complete copy of a World at a tick boundary (see World.checkpoint). Opaque. */
export interface WorldCheckpoint {
  readonly tick: number;
  /** Approximate memory held (dominated by the VM memory copy). */
  readonly byteLength: number;
}

interface CheckpointData extends WorldCheckpoint {
  owner: World;
  js: Record<string, unknown>;
  vm: RuntimeSnapshot;
}

/** World fields that are views onto other fields (e.g. goalView holds this.xs):
 *  not copied into checkpoints but rebuilt by restore(). */
const DERIVED_FIELDS: ReadonlySet<string> = new Set(["goalView"]);

/** Deep copy of plain simulation data. Frozen objects (inboxes, broadcast values)
 *  are immutable and shared; `keep` objects (VMs, the runtime, the level) are
 *  shared by reference; functions are shared. Class instances keep their prototype. */
function cloneState(v: unknown, keep: (o: object) => boolean): unknown {
  if (v === null || typeof v !== "object") return v;
  if (keep(v) || Object.isFrozen(v)) return v;
  if (ArrayBuffer.isView(v)) return (v as unknown as { slice(): unknown }).slice();
  if (Array.isArray(v)) return v.map((x) => cloneState(x, keep));
  if (v instanceof Map) return new Map([...v].map(([k, x]) => [k, cloneState(x, keep)]));
  if (v instanceof Set) return new Set([...v].map((x) => cloneState(x, keep)));
  const out = Object.create(Object.getPrototypeOf(v) as object) as Record<string, unknown>;
  for (const k of Object.keys(v)) out[k] = cloneState((v as Record<string, unknown>)[k], keep);
  return out;
}

/** A broadcast value over the level's size limit. The message names the limit; a
 *  small limit (a level whose radios carry "one small number") also says what fits. */
export function broadcastTooLarge(key: string, json: string, bytes: number, max: number): string {
  const shown = json.length > 40 ? `${json.slice(0, 37)}...` : json;
  let fits = "";
  if (max < 16) {
    const digits = Math.min(max, 15);
    fits = max === 1 ? ": a single digit" : `: a whole number up to ${"9".repeat(digits)}`;
    if (max >= 2) fits += `, or ${max === 2 ? "a one-digit negative number" : `down to -${"9".repeat(digits - 1)}`}`;
  }
  return `broadcast value too large: \`${key}\` is ${shown}, ${bytes} bytes as JSON, but this level's radios carry at most ${max} byte${max === 1 ? "" : "s"} per value${fits}`;
}

/** A broadcast of one key too many this tick. The message names the limit and the keys already sent. */
export function broadcastTooManyKeys(key: string, sent: string[], max: number): string {
  const list = sent.map((k) => `\`${k}\``).join(", ");
  return `too many broadcast keys this tick: this level's radios carry ${max} key${max === 1 ? "" : "s"} per tick, and ${list} ${sent.length === 1 ? "was" : "were"} already sent, so \`${key}\` can't go too. Broadcasting the same key again replaces its value`;
}

/** The first NaN, Infinity or -Infinity in a broadcast value, with its path (`[2].rank`), or null.
 *  JSON would turn it into null. Iterative and bounded: a cycle is left to JSON.stringify's error. */
function nonFinite(v: unknown): [string, string] | null {
  const seen = new Set<object>();
  const todo: [unknown, string][] = [[v, ""]];
  while (todo.length) {
    const [x, path] = todo.pop()!;
    if (typeof x === "number") {
      if (!Number.isFinite(x)) return [String(x), path];
      continue;
    }
    if (x === null || typeof x !== "object" || seen.has(x)) continue;
    seen.add(x);
    const entries = Array.isArray(x) ? x.map((e, i): [unknown, string] => [e, `${path}[${i}]`]) : Object.keys(x).map((k): [unknown, string] => [(x as Record<string, unknown>)[k], /^[A-Za-z_$][\w$]*$/.test(k) ? `${path}.${k}` : `${path}[${JSON.stringify(k)}]`]);
    for (let i = entries.length - 1; i >= 0; i--) todo.push(entries[i]!);
  }
  return null;
}

export interface WorldOptions {
  level: LevelConfig;
  seed: number;
  runtime: DroneRuntime;
  source: string;
  chunkName?: string;
  /** Per-drone log ring size (default 64). */
  logLines?: number;
  /** Per-drone event ring size (default 32). */
  eventLines?: number;
  /** Cap on comm links in a snapshot (default 4000). */
  maxLinks?: number;
  /** Leave the setup phase (every drone's top-level code and init()) to runSetup()
   *  or the first advance()/step(), so the debugger can pause in it. Default false:
   *  setup runs in the constructor and loadErrors() is complete at once. */
  deferSetup?: boolean;
}

const MAX_LOG_TEXT = 200;
const MAX_STATUS = 40;
const MAX_PAUSE_RESUMES = 1_000_000;

type VmState = "idle" | "suspended" | "fried" | "dead";

class Ring<T> {
  private items: T[] = [];
  private start = 0;
  constructor(private readonly cap: number) {}
  push(v: T): void {
    if (this.items.length < this.cap) this.items.push(v);
    else {
      this.items[this.start] = v;
      this.start = (this.start + 1) % this.cap;
    }
  }
  toArray(): T[] {
    return [...this.items.slice(this.start), ...this.items.slice(0, this.start)];
  }
}

interface Drone {
  id: number;
  vm: DroneVM;
  state: VmState;
  /** Intent declared by move()/stop(); survives across ticks only while suspended. */
  ix: number;
  iy: number;
  /** The move()/stop() call in effect for the tick in progress, or null if none yet. */
  moveCall: { line: number | null; dx: number; dy: number; stop: boolean; act?: "lift" | "drop" } | null;
  /** Latest move()/stop() call that a later one in the same tick replaced. */
  lastOverride: MoveOverride | null;
  /** Requested and applied move for the last completed tick (for snapshots). */
  reqX: number;
  reqY: number;
  movedX: number;
  movedY: number;
  led: [number, number, number];
  status: string;
  log: Ring<LogLine>;
  events: Ring<DroneEvent>;
  lastError: DroneEvent | null;
  outbox: Map<string, DroneValue>;
  /** Broadcasts from the previous tick, visible to neighbours this tick. */
  inbox: { [key: string]: DroneValue };
  instructionsLastTick: number;
  /** Last host-API call of the step() in progress (see HostBridge.callSite). */
  callLine: number | null;
  callFn: string;
  lastEnd: StepEnd | null;
  /** Staggered boot (LevelConfig.boot): the tick of the drone's first step(). */
  bootTick: number;
  /** False until the drone boots: it runs no code, sends nothing and stays dark. */
  booted: boolean;
  /** Its top-level code is still to run, at its boot tick (boot > 1, a VM with setup()). */
  setupPending: boolean;
  /** Set when the level took it out of the show (LevelConfig.failures): it has
   *  vanished. Its state is then "dead"; separate from booting. */
  lost: LostInfo | null;
  /** lift() or drop() this tick (ACT_*), replacing a move; ACT_NONE otherwise. */
  act: number;
  /** Index of the shelf it carries (World.shelves), or -1. */
  carrying: number;
}

const EMPTY_INBOX: { [key: string]: DroneValue } = Object.freeze({}) as { [key: string]: DroneValue };

function deepFreeze<T>(v: T): T {
  if (v !== null && typeof v === "object") {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
}

function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

function clampUnit(v: number): number {
  const t = Math.trunc(v);
  return t > 1 ? 1 : t < -1 ? -1 : t === 0 ? 0 : t; // also normalises -0
}

function clampByte(v: number): number {
  if (typeof v !== "number" || Number.isNaN(v)) return 0;
  const t = Math.trunc(v);
  return t < 0 ? 0 : t > 255 ? 255 : t;
}

export class World implements HostBridge {
  readonly level: NormalizedLevel;
  private readonly runtime: DroneRuntime;
  readonly seed: number;
  /** Number of completed ticks. Tick numbers start at 1. */
  tick = 0;
  outcome: RunOutcome | null = null;

  private readonly drones: Drone[] = [];
  private readonly xs: Int32Array;
  private readonly ys: Int32Array;
  private readonly hash: SpatialHash;
  private readonly obstaclesFlat: number[];
  private readonly palletsFlat: number[];
  private readonly maxLinks: number;
  /** The level's robots have sense() (LevelConfig.api lists it, or has no list). */
  private readonly hasSense: boolean;
  /** The level's robots have carrying(): neighbors() entries say whether each carries a shelf. */
  private readonly hasCarrying: boolean;
  /** Shelves (the object layer), in LevelConfig.shelves order. */
  private shelves: Shelf[];
  /** Resting shelves by cell: shelf index + 1, 0 for none (grid.index). */
  private restingAt: Int32Array;
  private readonly stationsFlat: number[];
  /** route()'s solid-cell buffer, reused between calls. */
  private routeScratch = new Uint8Array(0);
  /** The run's orders (LevelConfig.orders). */
  private orders: Order[];
  private readonly goal: GoalTracker | null;
  private readonly goalView: GoalView;
  private stats = { errors: 0, budgetEvents: 0, memoryDeaths: 0, fried: 0, moves: 0, ledTicks: 0 };
  /** Tick number currently being simulated (this.tick + 1 during tick()). */
  private cur = 0;
  /** Errors and memory deaths in the tick being simulated that end the run (onError "end"). */
  private codeDeaths: CrashReport[] = [];
  /** Level-caused failures so far, in order (LevelConfig.failures). */
  private failureLog: FailureEvent[] = [];

  constructor(opts: WorldOptions) {
    this.level = normalizeLevel(opts.level);
    this.seed = opts.seed >>> 0;
    this.runtime = opts.runtime;
    this.maxLinks = opts.maxLinks ?? 4000;
    this.hasSense = !this.level.config.api || this.level.config.api.includes("sense");
    this.hasCarrying = !this.level.config.api || this.level.config.api.includes("carrying");
    const { grid, config } = this.level;
    this.shelves = this.level.shelves.map((sh) => ({ name: sh.name, x: sh.x, y: sh.y, hx: sh.x, hy: sh.y, carriedBy: -1 }));
    this.restingAt = new Int32Array(grid.cellCount);
    this.shelves.forEach((sh, k) => (this.restingAt[grid.index(sh.x, sh.y)] = k + 1));
    this.stationsFlat = this.level.stationCells.flatMap((c) => [c.x, c.y]);
    this.orders = this.level.orders.map((o) => ({ shelf: o.shelf, picked: false, done: false, pick: o.pick, shelfIndex: this.shelves.findIndex((sh) => sh.name === o.shelf), onStation: 0 }));
    const rng = Xoshiro128ss.fromSeed(this.seed);
    const spawns = placeSpawns(this.level, rng);
    const n = config.droneCount;
    this.xs = new Int32Array(n);
    this.ys = new Int32Array(n);
    this.hash = new SpatialHash(grid.width, grid.height, config.comm.range);
    this.obstaclesFlat = this.level.obstacleCells.flatMap((c) => [c.x, c.y]);
    this.palletsFlat = this.level.palletCells.flatMap((c) => [c.x, c.y]);
    const seeds: number[] = [];
    for (let i = 0; i < n; i++) {
      this.xs[i] = spawns[i]!.x;
      this.ys[i] = spawns[i]!.y;
      seeds.push(rng.nextU32());
    }
    this.hash.rebuild(this.xs, this.ys, n);

    // Create every drone record before loading any script: init() may call neighbors().
    for (let i = 0; i < n; i++) {
      const bootTick = config.boot?.[i] ?? 1;
      const vm = opts.runtime.createDroneVM({ drone: i, seed: seeds[i]!, limits: config.vm, host: this, api: config.api });
      this.drones.push({
        id: i,
        vm,
        state: "idle",
        ix: 0,
        iy: 0,
        reqX: 0,
        reqY: 0,
        movedX: 0,
        movedY: 0,
        led: [0, 0, 0],
        status: "",
        log: new Ring(opts.logLines ?? 64),
        events: new Ring(opts.eventLines ?? 32),
        lastError: null,
        moveCall: null,
        lastOverride: null,
        outbox: new Map(),
        inbox: EMPTY_INBOX,
        instructionsLastTick: 0,
        callLine: null,
        callFn: "",
        lastEnd: null,
        bootTick,
        booted: bootTick <= 1,
        setupPending: false,
        lost: null,
        act: ACT_NONE,
        carrying: -1,
      });
    }
    this.goal = config.goal ? new GoalTracker(config.goal) : null;
    this.goalView = this.makeGoalView();
    const chunk = opts.chunkName ?? "drone";
    for (const d of this.drones) {
      // plan(): handed to the VM before (not prepended to) the player's code; see plan.ts.
      if (config.plan !== undefined) d.vm.loadPlan(config.plan);
      // A VM without compile()/setup() (the mock) loads in one go, here.
      // A VM with setup() runs a late-booting drone's top level at its boot tick;
      // the mock runs it here, and booting only delays its step().
      const resumable = !!(d.vm.compile && d.vm.setup);
      const r = resumable ? d.vm.compile!(opts.source, chunk) : d.vm.load(opts.source, chunk);
      if (!r.ok) this.loadFailed(d, r.error?.message ?? "load failed", r.error?.line ?? null);
      else d.setupPending = resumable && !d.booted;
      this.clearSetupIntent(d);
    }
    if (!opts.deferSetup) this.finishSetup();
  }

  /** Run (or resume) the setup phase up to its end, without starting tick 1.
   *  Returns the pause if a drone stopped at a breakpoint (or a step command),
   *  null once setup has finished (or had already). */
  runSetup(): PauseInfo | null {
    if (this.setupNext === null || this.outcome) return null;
    const r = this.advanceSetup(true);
    return r?.kind === "paused" ? r.pause : null;
  }

  /** Run the rest of the setup phase, never stopping at breakpoints (no-op once done). */
  finishSetup(): void {
    if (this.setupNext === null) return;
    this.setStepping(null, "none", false);
    this.follow = null;
    this.advanceSetup(false);
  }

  /** A drone whose program failed to compile or set up: it can never act. */
  private loadFailed(d: Drone, message: string, line: number | null): void {
    this.record(d, "load", message, line);
    this.stats.errors++;
    d.state = "fried";
    this.stats.fried++;
  }

  /** Intents never carry from setup into tick 1 (actions throw in setup anyway: noActionInSetup). */
  private clearSetupIntent(d: Drone): void {
    d.ix = 0;
    d.iy = 0;
    d.act = ACT_NONE;
    d.moveCall = null;
  }

  get droneCount(): number {
    return this.drones.length;
  }

  /** Load errors (one per drone that failed to load), for surfacing a script error.
   *  Compile errors are known from construction. Errors that the top-level code or
   *  init() raise when they run are known once setup has run: at once by default,
   *  with `deferSetup` only once runSetup()/advance()/step() has finished it (see setupDone). */
  loadErrors(): { id: number; message: string }[] {
    return this.drones.flatMap((d) => (d.lastError?.kind === "load" ? [{ id: d.id, message: d.lastError.message }] : []));
  }

  dispose(): void {
    for (const d of this.drones) d.vm.dispose();
  }

  // ---------------------------------------------------------------- tick

  /** Simulate one tick. Returns the outcome once the run has ended (no-op afterwards).
   *  Never stops at breakpoints: debugger pauses are resumed at once, and a tick
   *  left suspended by advance() is completed. */
  step(): RunOutcome | null {
    if (this.outcome) return this.outcome;
    for (;;) {
      const r = this.advanceTick(false);
      if (r.kind === "tick") return r.outcome;
    }
  }

  /** Tick phase 1: start tick this.tick + 1. */
  private beginTick(): void {
    this.cur = this.tick + 1;
    this.codeDeaths = [];

    // 1. Deliver last tick's broadcasts.
    for (const d of this.drones) {
      if (d.outbox.size === 0) {
        d.inbox = EMPTY_INBOX;
        continue;
      }
      const keys = [...d.outbox.keys()].sort();
      const inbox: { [key: string]: DroneValue } = {};
      for (const k of keys) inbox[k] = d.outbox.get(k)!;
      d.inbox = Object.freeze(inbox);
      d.outbox.clear();
    }

    // 2. Level-caused failures due this tick: the victims vanish before anyone runs.
    for (const f of this.dueFailures(this.cur)) {
      const cells = f.drones.map((i) => ({ x: this.xs[i]!, y: this.ys[i]! }));
      for (const i of f.drones) this.kill(this.drones[i]!, "dead", "level", f.cause);
      this.failureLog.push({ tick: this.cur, drones: f.drones, cells, cause: f.cause });
    }

    // 3. Run every drone in id order: see advanceTick().
  }

  /** The failures due at the start of tick `tick`, with the drones each takes:
   *  live ones only, each drone at most once, ascending. Pure: it reads the state
   *  at the tick boundary before `tick`, which beginTick() has not changed yet
   *  (the debugger asks ahead, between ticks). "n random lit drones" are drawn
   *  from the test seed and the failure's index, so a rewind redraws the same. */
  private dueFailures(tick: number): { cause: string; drones: number[] }[] {
    const fs = this.level.config.failures;
    if (!fs || fs.length === 0) return [];
    const out: { cause: string; drones: number[] }[] = [];
    const taken = new Set<number>();
    const n = this.drones.length;
    const live = (i: number) => this.alive(i) && !taken.has(i);
    for (const [k, f] of fs.entries()) {
      let at: number | null = f.tick ?? null;
      if (f.afterCheckpoint !== undefined) {
        const r = this.goal?.reachedAt(f.afterCheckpoint) ?? null;
        at = r === null ? null : r + (f.delay ?? 1);
      }
      if (at !== tick) continue;
      let ids: number[] = [];
      if (f.drones) ids = f.drones.filter(live);
      else if (f.cells) {
        for (const c of f.cells) {
          for (let i = 0; i < n; i++) if (live(i) && this.xs[i] === c.x && this.ys[i] === c.y) ids.push(i);
        }
      } else if (f.randomLit !== undefined) {
        const lit: number[] = [];
        for (let i = 0; i < n; i++) if (live(i) && this.drones[i]!.booted && !isDark(this.drones[i]!.led)) lit.push(i);
        const rng = Xoshiro128ss.fromSeed((this.seed + Math.imul(k + 1, 0x9e3779b9)) >>> 0);
        const m = Math.min(f.randomLit, lit.length);
        for (let j = 0; j < m; j++) {
          const r = j + rng.nextInt(lit.length - j);
          const t = lit[j]!;
          lit[j] = lit[r]!;
          lit[r] = t;
        }
        ids = lit.slice(0, m);
      }
      ids = [...new Set(ids)].sort((a, b) => a - b);
      if (ids.length === 0) continue;
      for (const i of ids) taken.add(i);
      out.push({ cause: f.cause ?? "failure", drones: ids });
    }
    return out;
  }

  /** Tick phases 3-5, after every drone has run; toX/toY are the intended cells,
   *  acts the lift()/drop() actions (ACT_*). */
  private finishTick(toX: Int32Array, toY: Int32Array, acts: Uint8Array): RunOutcome | null {
    const n = this.drones.length;

    // 3. Resolve moves: a transaction over robots and the shelves they carry.
    // Its invariants are asserted first; a broken one is the engine's bug.
    // Drones the level took out have vanished: they hold no cell.
    if (this.shelves.length) this.checkShelves("before the moves");
    const ids: number[] = [];
    const from: Cell[] = [];
    const to: Cell[] = [];
    const laden: boolean[] = [];
    for (let i = 0; i < n; i++) {
      if (this.drones[i]!.lost) continue;
      ids.push(i);
      from.push({ x: this.xs[i]!, y: this.ys[i]! });
      to.push({ x: toX[i]!, y: toY[i]! });
      laden.push(this.drones[i]!.carrying >= 0);
    }
    const { grid, blocked, config } = this.level;
    const res = resolveMoves({ width: grid.width, height: grid.height, blocked, ids, from, to, ...(this.shelves.length ? { laden, shelfAt: this.restingAt } : {}) });
    for (let k = 0; k < ids.length; k++) {
      if (!res.moved[k]) continue;
      const i = ids[k]!;
      const d = this.drones[i]!;
      d.movedX = toX[i]! - this.xs[i]!;
      d.movedY = toY[i]! - this.ys[i]!;
      this.stats.moves += Math.abs(d.movedX) + Math.abs(d.movedY);
      this.xs[i] = toX[i]!;
      this.ys[i] = toY[i]!;
    }
    this.hash.rebuild(this.xs, this.ys, n);
    if (this.shelves.length) {
      // Carried shelves go where their carriers ended up (a crashed or
      // stationary carrier leaves its shelf where it is), then lifts and drops:
      // each was its robot's action for the tick, so that robot did not move.
      for (const sh of this.shelves) {
        if (sh.carriedBy < 0) continue;
        sh.x = this.xs[sh.carriedBy]!;
        sh.y = this.ys[sh.carriedBy]!;
      }
      for (let i = 0; i < n; i++) {
        if (acts[i] === ACT_LIFT) this.applyLift(i);
        else if (acts[i] === ACT_DROP) this.applyDrop(i);
      }
      this.checkShelves("after the moves");
      this.updateOrders();
    }

    // 4. Goal and lose conditions. Deaths caused by the player's code (collisions,
    // errors, memory) end the run, errors first: they are root causes, and an
    // errored drone stayed put, so a collision with it may follow from the error.
    if (this.codeDeaths.length > 0 || res.crashes.length > 0) {
      const crashes: CrashReport[] = [...this.codeDeaths, ...res.crashes.map((c) => ({ tick: this.cur, ...c }))];
      this.outcome = { kind: "crash", tick: this.cur, crashes };
    }
    for (let i = 0; i < n; i++) {
      const l = this.drones[i]!.led;
      if (this.alive(i) && (l[0] | l[1] | l[2]) !== 0) this.stats.ledTicks++;
    }
    if (this.goal && this.goal.update(this.goalView, this.cur) && !this.outcome) this.outcome = { kind: "goal", tick: this.cur };
    if (!this.outcome && this.cur >= config.maxTicks) this.outcome = { kind: "timeout", tick: this.cur };

    // 5. Advance.
    this.tick = this.cur;
    return this.outcome;
  }

  /** The move transaction's invariants: every carried shelf is on its carrier's
   *  cell, and its carrier is a live robot carrying it (not lost); every resting
   *  shelf is in restingAt, and nothing else is. Throws EngineInvariantError. */
  private checkShelves(when: string): void {
    const { grid } = this.level;
    let resting = 0;
    for (const [k, sh] of this.shelves.entries()) {
      const c = sh.carriedBy;
      if (c < 0) {
        resting++;
        if (this.restingAt[grid.index(sh.x, sh.y)] !== k + 1) throw new EngineInvariantError(`${when}, tick ${this.cur}: shelf "${sh.name}" rests at (${sh.x}, ${sh.y}) but the floor doesn't have it there`);
        continue;
      }
      const d = this.drones[c];
      if (!d || !this.alive(c) || d.lost) throw new EngineInvariantError(`${when}, tick ${this.cur}: shelf "${sh.name}" is carried by drone ${c}, which isn't a live drone`);
      if (d.carrying !== k) throw new EngineInvariantError(`${when}, tick ${this.cur}: shelf "${sh.name}" is carried by drone ${c}, but drone ${c} isn't carrying it`);
      if (this.xs[c] !== sh.x || this.ys[c] !== sh.y) throw new EngineInvariantError(`${when}, tick ${this.cur}: shelf "${sh.name}" is at (${sh.x}, ${sh.y}) but its carrier, drone ${c}, is at (${this.xs[c]}, ${this.ys[c]})`);
    }
    for (const d of this.drones) {
      if (d.carrying >= 0 && this.shelves[d.carrying]?.carriedBy !== d.id) throw new EngineInvariantError(`${when}, tick ${this.cur}: drone ${d.id} thinks it carries shelf ${d.carrying}, which isn't on it`);
    }
    let floor = 0;
    for (let i = 0; i < this.restingAt.length; i++) if (this.restingAt[i]) floor++;
    if (floor !== resting) throw new EngineInvariantError(`${when}, tick ${this.cur}: ${floor} shelves on the floor, but ${resting} resting`);
  }

  /** lift(), applied after the moves: the resting shelf in the robot's cell is now
   *  carried by it. The call checked this; it is asserted again here. */
  private applyLift(i: number): void {
    const d = this.drones[i]!;
    const at = this.level.grid.index(this.xs[i]!, this.ys[i]!);
    const k = this.restingAt[at]! - 1;
    if (k < 0 || d.carrying >= 0 || !this.alive(i)) throw new EngineInvariantError(`tick ${this.cur}: drone ${i}'s lift() at (${this.xs[i]}, ${this.ys[i]}) has ${k < 0 ? "no shelf to lift" : "a shelf already on it"}`);
    this.restingAt[at] = 0;
    this.shelves[k]!.carriedBy = i;
    d.carrying = k;
  }

  /** drop(), applied after the moves: the shelf the robot carries rests in its cell. */
  private applyDrop(i: number): void {
    const d = this.drones[i]!;
    const at = this.level.grid.index(this.xs[i]!, this.ys[i]!);
    const k = d.carrying;
    if (k < 0 || this.restingAt[at] || this.level.stationAt[at]) throw new EngineInvariantError(`tick ${this.cur}: drone ${i}'s drop() at (${this.xs[i]}, ${this.ys[i]}) ${k < 0 ? "has nothing to drop" : this.restingAt[at] ? "lands on a resting shelf" : "is on a station"}`);
    this.restingAt[at] = k + 1;
    this.shelves[k]!.carriedBy = -1;
    d.carrying = -1;
  }

  /** Orders, at the end of a tick: a shelf on a station counts a tick towards its
   *  pick; once picked, the order is done when the shelf rests in its home cell. */
  private updateOrders(): void {
    const { grid, stationAt } = this.level;
    for (const o of this.orders) {
      if (o.done) continue;
      const sh = this.shelves[o.shelfIndex]!;
      if (stationAt[grid.index(sh.x, sh.y)]) {
        o.onStation++;
        if (o.onStation >= o.pick) o.picked = true;
      } else o.onStation = 0;
      if (o.picked && sh.carriedBy < 0 && sh.x === sh.hx && sh.y === sh.hy) {
        o.done = true;
        o.doneTick = this.cur;
      }
    }
  }

  /** Run up to `ticks` ticks, stopping early if the run ends. */
  run(ticks: number): RunOutcome | null {
    for (let k = 0; k < ticks && !this.outcome; k++) this.step();
    return this.outcome;
  }

  // ---------------------------------------------------------------- debugger (M2)
  //
  // A tick can stop partway through phase 2: when a drone's VM pauses (breakpoint
  // or single step), advance() returns at once with that drone suspended inside
  // step(). Drones before it (in id order) have run this tick, later ones have
  // not. Nothing a drone does is visible to the others before the tick ends
  // (moves are applied in finishTick, broadcasts are delivered next tick), and
  // the VM's instruction budget does not depend on time, so a run with pauses
  // ends in exactly the same state as one without (see world.debug.test.ts).

  /** The setup phase (top-level code and init() of every drone, before tick 1):
   *  index of the next drone to set up, or null once setup has finished. A pause
   *  in setup reports tick 0. */
  private setupNext: number | null = 0;
  /** The tick in progress (phase 2 not finished): next drone index to run, intended cells and lift()/drop() actions. */
  private inTick: { next: number; toX: Int32Array; toY: Int32Array; acts: Uint8Array } | null = null;
  private pausedAt: (PauseInfo & { index: number }) | null = null;
  private breakpointList: Breakpoint[] = [];
  /** Index of the drone whose VM has a step mode other than "none" (at most one). */
  private stepping: number | null = null;
  /** The stepping mode was set by `follow` (pause at the first line), not by a user step. */
  private steppingFromFollow = false;
  /** Drone index to pause at its first line the next time it runs: a step command
   *  ran off the end of its step(), so stepping continues in its next tick. */
  private follow: number | null = null;

  /** Called after every completed tick, and after the setup phase, at the tick
   *  boundary (SimHost takes rewind checkpoints here). */
  onTickEnd: (() => void) | null = null;

  /** Where the simulation is paused mid-tick, or null. */
  get paused(): PauseInfo | null {
    if (!this.pausedAt) return null;
    const { index: _index, ...p } = this.pausedAt;
    return p;
  }

  /** True while a step command waits for its drone to run again in a later tick. */
  get following(): boolean {
    return this.follow !== null;
  }

  /** True between the start of a tick and its end (i.e. paused mid-tick), or
   *  between the start and the end of the setup phase (paused in setup). */
  get midTick(): boolean {
    return this.inTick !== null || (this.setupNext !== null && (this.setupNext > 0 || this.pausedAt !== null));
  }

  /** True once every drone's top-level code and init() have run (see WorldOptions.deferSetup). */
  get setupDone(): boolean {
    return this.setupNext === null;
  }

  /** True while paused in the setup phase, or in the top-level code of a drone booting late. */
  get inSetup(): boolean {
    return (this.setupNext !== null && this.pausedAt !== null) || !!this.pausedAt?.booting;
  }

  /** Set the breakpoints: a line for every drone, or `{ line, drone }` for drone `drone` only
   *  (its id). Each drone's VM gets just its own lines. They pause advance(), never step(). */
  setBreakpoints(bps: readonly Breakpoint[]): void {
    this.breakpointList = normalizeBreakpoints(bps);
    const all = this.breakpointList.every((b) => typeof b === "number") ? (this.breakpointList as number[]) : null;
    for (const d of this.drones) d.vm.setBreakpoints?.(all ?? breakpointLinesFor(this.breakpointList, d.id));
  }

  get breakpoints(): readonly Breakpoint[] {
    return this.breakpointList;
  }

  /** Run until the current (or next) tick ends, or until a drone pauses. */
  advance(): AdvanceResult {
    return this.advanceTick(true);
  }

  /** Resume a paused drone with a step mode ("none" = continue), then advance().
   *  When not paused mid-tick, "into"/"over"/"out" pause drone `droneId` (default:
   *  the first live drone) at its first line in the next tick. */
  resume(mode: StepMode, droneId?: number): AdvanceResult {
    if (this.outcome) return { kind: "tick", outcome: this.outcome };
    const p = this.pausedAt;
    if (p) this.setStepping(p.index, mode, false);
    else if (mode !== "none") {
      // A drone that runs next tick: live, booted by then, and not failing at its start.
      const failing = new Set(this.dueFailures(this.tick + 1).flatMap((f) => f.drones));
      const runs = (k: number) => this.alive(k) && this.drones[k]!.bootTick <= this.tick + 1 && !failing.has(k);
      let i = droneId !== undefined ? droneId : -1;
      if (!this.drones[i] || !runs(i)) i = this.drones.findIndex((_, k) => runs(k));
      this.follow = i >= 0 ? i : null;
    }
    return this.advanceTick(true);
  }

  private setStepping(i: number | null, mode: StepMode, fromFollow: boolean): void {
    if (this.stepping !== null && this.stepping !== i) this.drones[this.stepping]?.vm.setStepMode?.("none");
    this.stepping = null;
    if (i === null) return;
    this.drones[i]!.vm.setStepMode?.(mode);
    if (mode !== "none") {
      this.stepping = i;
      this.steppingFromFollow = fromFollow;
    }
  }

  // ---------------------------------------------------------------- checkpoints (M2 rewind)

  /** True if checkpoint() works: the runtime can snapshot its VMs (the JS runtime can, the mock cannot). */
  get canCheckpoint(): boolean {
    return !!(this.runtime.snapshot && this.runtime.restore);
  }

  /** Capture the whole simulation, JS state and VM memory, at a tick boundary.
   *  Null if the runtime cannot snapshot. The JS state is copied generically
   *  (every own field), so fields added later are included automatically as
   *  long as they hold plain data. */
  checkpoint(): WorldCheckpoint | null {
    if (this.midTick) throw new Error("World.checkpoint: only at a tick boundary");
    if (!this.runtime.snapshot || !this.runtime.restore) return null;
    const vm = this.runtime.snapshot();
    const keep = this.keepByReference();
    const js: Record<string, unknown> = {};
    for (const k of Object.keys(this)) if (!DERIVED_FIELDS.has(k)) js[k] = cloneState((this as unknown as Record<string, unknown>)[k], keep);
    const cp: CheckpointData = { tick: this.tick, byteLength: vm.byteLength + 200 * this.drones.length, owner: this, js, vm };
    return cp;
  }

  /** Go back (or forward) to a checkpoint taken from this World. Works mid-tick too:
   *  the partial tick is discarded. Breakpoints revert to those of the checkpoint. */
  restore(checkpoint: WorldCheckpoint): void {
    const cp = checkpoint as CheckpointData;
    if (cp.owner !== this) throw new Error("World.restore: checkpoint belongs to another world");
    this.runtime.restore!(cp.vm);
    const keep = this.keepByReference();
    const self = this as unknown as Record<string, unknown>;
    for (const k of Object.keys(cp.js)) self[k] = cloneState(cp.js[k], keep);
    // Derived views hold references to the fields just replaced: rebuild them.
    self.goalView = this.makeGoalView();
  }

  private keepByReference(): (o: object) => boolean {
    const shared = new Set<object>([this.runtime, this.level]);
    for (const d of this.drones) shared.add(d.vm);
    return (o) => shared.has(o);
  }

  /** Phase 2, resumable. `breaks`: return on a VM pause instead of resuming it. */
  private advanceTick(breaks: boolean): AdvanceResult {
    if (this.outcome) return { kind: "tick", outcome: this.outcome };
    if (!breaks) {
      this.setStepping(null, "none", false);
      this.follow = null;
    }
    if (this.setupNext !== null) {
      const r = this.advanceSetup(breaks);
      if (r) return r;
    }
    if (!this.inTick) {
      this.beginTick();
      const n = this.drones.length;
      this.inTick = { next: 0, toX: new Int32Array(n), toY: new Int32Array(n), acts: new Uint8Array(n) };
    }
    const t = this.inTick;
    const n = this.drones.length;
    for (; t.next < n; t.next++) {
      const i = t.next;
      const d = this.drones[i]!;
      let res: StepResult;
      const resumed = this.pausedAt?.index === i ? this.pausedAt : null;
      if (resumed) {
        this.pausedAt = null;
      } else {
        d.reqX = d.reqY = d.movedX = d.movedY = 0;
        t.toX[i] = this.xs[i]!;
        t.toY[i] = this.ys[i]!;
        t.acts[i] = ACT_NONE;
        if (d.state === "fried" || d.state === "dead" || this.cur < d.bootTick) {
          if (this.follow === i) this.follow = null;
          continue;
        }
        d.booted = true;
        if (d.state === "idle") {
          d.ix = 0;
          d.iy = 0;
          d.act = ACT_NONE;
          d.moveCall = null;
          d.callLine = null;
          d.callFn = "";
        }
        if (this.follow === i) {
          this.follow = null;
          this.setStepping(i, "into", true);
        }
      }
      if (d.setupPending) {
        // Staggered boot: the drone's top-level code runs now, then its first step().
        const r = this.bootSetup(i, breaks);
        if (r) return r;
        if (!d.booted || d.state !== "idle") continue; // its top level failed: it never runs
        if (this.follow === i) {
          this.follow = null;
          this.setStepping(i, "into", true);
        }
        res = d.vm.step();
      } else {
        res = d.vm.step();
      }
      if (res.status === "paused") {
        if (breaks) {
          if (res.reason === "breakpoint") this.follow = null; // a breakpoint cancels a pending step
          this.pausedAt = { index: i, tick: this.cur, droneId: d.id, line: res.line, depth: res.depth, reason: res.reason, instructions: res.instructions };
          return { kind: "paused", pause: this.paused! };
        }
        for (let k = 0; res.status === "paused" && k < MAX_PAUSE_RESUMES; k++) res = d.vm.step();
      }
      if (this.stepping === i) {
        // The stepped drone left step(): keep stepping in its next tick.
        if (!this.steppingFromFollow) this.follow = i;
        this.setStepping(null, "none", false);
      }
      if (this.applyResult(d, res)) {
        d.reqX = d.ix;
        d.reqY = d.iy;
        t.toX[i] = this.xs[i]! + d.ix;
        t.toY[i] = this.ys[i]! + d.iy;
        t.acts[i] = d.act;
      }
    }
    this.inTick = null;
    const outcome = this.finishTick(t.toX, t.toY, t.acts);
    this.onTickEnd?.();
    return { kind: "tick", outcome };
  }

  /** The setup phase, resumable like a tick: every live drone runs its top level
   *  and init() in id order. Returns the pause, or null once setup has finished. */
  private advanceSetup(breaks: boolean): AdvanceResult | null {
    this.cur = 0;
    const n = this.drones.length;
    for (; this.setupNext !== null && this.setupNext < n; this.setupNext++) {
      const i = this.setupNext;
      const d = this.drones[i]!;
      const vm = d.vm;
      if (!vm.setup) continue; // loaded in the constructor
      if (d.setupPending) {
        // Boots later: its top level runs in its boot tick (bootSetup).
        if (this.follow === i) this.follow = null;
        continue;
      }
      if (this.pausedAt?.index === i) this.pausedAt = null;
      else {
        if (d.state !== "idle") {
          if (this.follow === i) this.follow = null;
          continue;
        }
        if (this.follow === i) {
          this.follow = null;
          this.setStepping(i, "into", true);
        }
      }
      let res = vm.setup();
      if (res.status === "paused") {
        if (breaks) {
          if (res.reason === "breakpoint") this.follow = null;
          this.pausedAt = { index: i, tick: 0, droneId: d.id, line: res.line, depth: res.depth, reason: res.reason, instructions: res.instructions };
          return { kind: "paused", pause: this.paused! };
        }
        for (let k = 0; res.status === "paused" && k < MAX_PAUSE_RESUMES; k++) res = vm.setup();
      }
      if (this.stepping === i) {
        // The stepped drone finished setup: keep stepping in its tick 1.
        if (!this.steppingFromFollow) this.follow = i;
        this.setStepping(null, "none", false);
      }
      if (res.status !== "ok") {
        const err = res.status === "error" || res.status === "memory" ? res.error : { message: res.status === "paused" ? "paused too long" : "drone VM is dead", line: null };
        this.loadFailed(d, err.message, err.line);
      }
      this.clearSetupIntent(d);
    }
    this.setupNext = null;
    this.onTickEnd?.(); // the boundary before tick 1 (SimHost's tick-0 checkpoint)
    return null;
  }

  /** Staggered boot: run (or resume) drone i's top-level code in its boot tick,
   *  pausable like the setup phase. Returns the pause, or null once it has run
   *  (setupPending is then false). A failure is a runtime error at the boot tick:
   *  the drone is fried (it has no step() to run) and, with onError "end", the run ends. */
  private bootSetup(i: number, breaks: boolean): AdvanceResult | null {
    const d = this.drones[i]!;
    let res = d.vm.setup!();
    if (res.status === "paused") {
      if (breaks) {
        if (res.reason === "breakpoint") this.follow = null;
        this.pausedAt = { index: i, tick: this.cur, droneId: d.id, line: res.line, depth: res.depth, reason: res.reason, instructions: res.instructions, booting: true };
        return { kind: "paused", pause: this.paused! };
      }
      for (let k = 0; res.status === "paused" && k < MAX_PAUSE_RESUMES; k++) res = d.vm.setup!();
    }
    if (this.stepping === i) {
      // The stepped drone finished its top level: keep stepping in its step().
      if (!this.steppingFromFollow) this.follow = i;
      this.setStepping(null, "none", false);
    }
    d.setupPending = false;
    this.clearSetupIntent(d);
    d.callLine = null;
    d.callFn = "";
    if (res.status !== "ok") {
      const err = res.status === "error" || res.status === "memory" ? res.error : { message: res.status === "paused" ? "paused too long" : "drone VM is dead", line: null };
      if ("instructions" in res) d.instructionsLastTick = res.instructions;
      d.lastEnd = { tick: this.cur, kind: "error", line: err.line };
      this.stats.errors++;
      this.record(d, "error", err.message, err.line);
      this.kill(d, "fried", "code");
      if (this.level.onError === "end") this.endRun(d, res.status === "memory" ? "memory" : "error", err.message, err.line);
    }
    return null;
  }

  /** Returns true when the drone's intent should be applied this tick. */
  private applyResult(d: Drone, res: StepResult): boolean {
    if ("instructions" in res) d.instructionsLastTick = res.instructions;
    d.lastEnd = this.stepEnd(d, res);
    switch (res.status) {
      case "ok":
        d.state = "idle";
        return true;
      case "suspended":
        // Yield mode: the drone is still "thinking". Its pending intent is kept and
        // applied on the tick its step() finally returns.
        d.state = "suspended";
        this.stats.budgetEvents++;
        this.record(d, "suspended", "instruction budget used up; step() continues next tick", res.line);
        return false;
      case "budget":
        d.state = "idle";
        this.stats.budgetEvents++;
        this.record(d, "budget", "instruction budget exceeded; step() aborted", res.line);
        // Going over the CPU budget is not a death (docs/design.md); only legacy "fry" levels fry the drone.
        if (this.level.onError === "fry") this.kill(d, "fried", "code");
        return false;
      case "paused": // only reachable if the resume guard ran out
      case "error": {
        d.state = "idle";
        this.stats.errors++;
        const err = res.status === "error" ? res.error : { message: "paused too long", line: res.line };
        this.record(d, "error", err.message, err.line);
        if (this.level.onError === "end") this.endRun(d, "error", err.message, err.line);
        else if (this.level.onError === "fry") this.kill(d, "fried", "code");
        return false;
      }
      case "memory":
        this.stats.memoryDeaths++;
        this.record(d, "memory", res.error.message, res.error.line);
        this.kill(d, "dead", "code");
        if (this.level.onError === "end") this.endRun(d, "memory", res.error.message, res.error.line);
        return false;
      case "dead":
        this.kill(d, "dead", "code");
        return false;
    }
  }

  /** A death caused by the player's code: the run ends at the end of this tick (as a crash). */
  private endRun(d: Drone, reason: "error" | "memory", message: string, line: number | null): void {
    const i = d.id;
    this.codeDeaths.push({ tick: this.cur, drones: [d.id], cells: [{ x: this.xs[i]!, y: this.ys[i]! }], reason, message, line });
  }

  private stepEnd(d: Drone, res: StepResult): StepEnd | null {
    switch (res.status) {
      case "ok":
        return { tick: this.cur, kind: "call", line: d.callLine, fn: d.callFn || undefined };
      case "suspended":
      case "budget":
        return { tick: this.cur, kind: "budget", line: res.line };
      case "paused":
        return { tick: this.cur, kind: "error", line: res.line };
      case "error":
      case "memory":
        return { tick: this.cur, kind: "error", line: res.error.line };
      case "dead":
        return d.lastEnd;
    }
  }

  /** Take a drone out of the show. A death caused by the player's code ("code")
   *  counts as fried; the caller ends the run where the level says so (endRun).
   *  A "level" death (LevelConfig.failures) is a mechanic: it never ends the run.
   *  The drone vanishes (no wreck, no cell, no radio, out of neighbors()), its
   *  `lost` says why, and goal predicates ignore it like any dead drone. */
  private kill(d: Drone, state: "fried" | "dead", cause: DeathCause, why = "failure"): void {
    if (d.state === "fried" || d.state === "dead") return;
    d.state = state;
    d.ix = d.iy = 0;
    d.act = ACT_NONE;
    if (d.carrying >= 0) {
      // A robot that dies puts its shelf down where it stands (wrecks, which
      // pin it, arrive with roadmap item 8). Its cell can't hold a resting
      // shelf: a laden robot never enters one.
      const sh = this.shelves[d.carrying]!;
      sh.carriedBy = -1;
      this.restingAt[this.level.grid.index(sh.x, sh.y)] = d.carrying + 1;
      d.carrying = -1;
    }
    if (cause === "code") {
      this.stats.fried++;
      return;
    }
    d.lost = { tick: this.cur, cause: why };
    d.setupPending = false;
    d.outbox.clear();
    d.inbox = EMPTY_INBOX;
    this.record(d, "lost", `${why} at tick ${this.cur}: the level took this drone out of the show (not your code)`, null);
  }

  private record(d: Drone, kind: DroneEventKind, message: string, line: number | null): void {
    const ev: DroneEvent = { tick: this.cur, kind, message, line };
    d.events.push(ev);
    if (kind !== "suspended" && kind !== "lost") d.lastError = ev;
  }

  // ---------------------------------------------------------------- goals

  private alive(i: number): boolean {
    const s = this.drones[i]!.state;
    return s === "idle" || s === "suspended";
  }

  private makeGoalView(): GoalView {
    return {
      n: this.drones.length,
      width: this.level.grid.width,
      height: this.level.grid.height,
      xs: this.xs,
      ys: this.ys,
      alive: (i) => this.alive(i),
      led: (i): RGB => this.drones[i]!.led,
      orders: () => this.orders.map((o): OrderState => ({ shelf: o.shelf, picked: o.picked, done: o.done, ...(o.doneTick !== undefined ? { doneTick: o.doneTick } : {}) })),
      commConnected: (live) => {
        const seen = new Uint8Array(this.drones.length);
        const stack = [live[0]!];
        seen[live[0]!] = 1;
        let count = 0;
        const r = this.level.config.comm.range;
        while (stack.length) {
          const i = stack.pop()!;
          count++;
          this.hash.queryChebyshev(this.xs[i]!, this.ys[i]!, r, this.xs, this.ys, (j) => {
            if (!seen[j] && this.alive(j)) {
              seen[j] = 1;
              stack.push(j);
            }
          });
        }
        return count === live.length;
      },
      };
  }

  // ---------------------------------------------------------------- HostBridge

  private drone(i: number): Drone {
    const d = this.drones[i];
    if (!d) throw new HostError(`no such drone ${i}`);
    return d;
  }

  id(drone: number): number {
    return this.drone(drone).id;
  }

  pos(drone: number): [x: number, y: number] {
    this.drone(drone);
    return [this.xs[drone]!, this.ys[drone]!];
  }

  /** Actions (move, stop, broadcast, light, status) act on the world, so they only
   *  work in step(). In setup (top-level code, init() and anything they call) they
   *  throw: a load error. Reads (id, pos, neighbors, plan, random) and log() work. */
  private noActionInSetup(fn: string, drone: number): void {
    if (this.setupNext !== null) throw new HostError(`${fn}() only works inside step(): top-level code runs once, before tick 1. Call it from step() instead.`);
    const d = this.drones[drone];
    if (d?.setupPending) throw new HostError(`${fn}() only works inside step(): top-level code runs once, when the drone boots (tick ${d.bootTick}). Call it from step() instead.`);
  }

  move(drone: number, dx: number, dy: number): void {
    const d = this.drone(drone);
    this.noActionInSetup("move", drone);
    if (typeof dx !== "number" || typeof dy !== "number" || !Number.isFinite(dx) || !Number.isFinite(dy)) {
      throw new HostError("move(dx, dy) expects two finite numbers");
    }
    if (!Number.isInteger(dx) || !Number.isInteger(dy)) {
      // Truncating would turn move(0.5, 0) into a silent stand-still.
      throw new HostError(`move(dx, dy) takes whole numbers; got move(${dx}, ${dy}). Round first, e.g. Math.round or Math.sign`);
    }
    const cx = clampUnit(dx);
    const cy = clampUnit(dy);
    if (cx !== 0 && cy !== 0) throw new HostError("diagonal moves are not allowed in this level");
    this.noteMoveCall(d, cx, cy, false);
    d.ix = cx;
    d.iy = cy;
    d.act = ACT_NONE;
  }

  stop(drone: number): void {
    const d = this.drone(drone);
    this.noActionInSetup("stop", drone);
    this.noteMoveCall(d, 0, 0, true);
    d.ix = 0;
    d.iy = 0;
    d.act = ACT_NONE;
  }

  /** "The last move() in a tick wins": remember when a call replaces an earlier one.
   *  lift() and drop() are actions like a move, and take part. */
  private noteMoveCall(d: Drone, dx: number, dy: number, stop: boolean, act?: "lift" | "drop"): void {
    const prev = d.moveCall;
    if (prev) {
      d.lastOverride = { tick: this.cur, line: prev.line, dx: prev.dx, dy: prev.dy, byLine: d.callLine, byDx: dx, byDy: dy, byStop: stop, ...(prev.act ? { act: prev.act } : {}), ...(act ? { byAct: act } : {}) };
    }
    d.moveCall = { line: d.callLine, dx, dy, stop, ...(act ? { act } : {}) };
  }

  /** "(x, y)" of drone i. */
  private at(i: number): string {
    return `(${this.xs[i]}, ${this.ys[i]})`;
  }

  /** lift(): this tick, instead of moving, lift the resting shelf in this cell.
   *  Wrong calls are runtime errors at the call (they end the run). */
  lift(drone: number): void {
    const d = this.drone(drone);
    this.noActionInSetup("lift", drone);
    if (d.carrying >= 0) throw new HostError(`lift(): this drone is already carrying shelf ${this.shelves[d.carrying]!.name}. A drone carries one shelf at a time: drop() it first`);
    const k = this.restingAt[this.level.grid.index(this.xs[drone]!, this.ys[drone]!)]! - 1;
    if (k < 0) throw new HostError(`lift(): there is no shelf here at ${this.at(drone)} to lift. Drive under one first: sense() shows a shelf you are under at dx 0, dy 0`);
    this.noteMoveCall(d, 0, 0, false, "lift");
    d.ix = 0;
    d.iy = 0;
    d.act = ACT_LIFT;
  }

  /** drop(): this tick, instead of moving, put the carried shelf down in this cell. */
  drop(drone: number): void {
    const d = this.drone(drone);
    this.noActionInSetup("drop", drone);
    if (d.carrying < 0) throw new HostError("drop(): this drone isn't carrying a shelf, so there is nothing to drop. carrying() says what it carries (null for nothing)");
    if (this.level.stationAt[this.level.grid.index(this.xs[drone]!, this.ys[drone]!)]) {
      const sh = this.shelves[d.carrying]!;
      throw new HostError(`drop(): this is the packing station at ${this.at(drone)}, and a shelf can't be left on it. Take shelf ${sh.name} back to its home cell (${sh.hx}, ${sh.hy}) and drop it there`);
    }
    this.noteMoveCall(d, 0, 0, false, "drop");
    d.ix = 0;
    d.iy = 0;
    d.act = ACT_DROP;
  }

  /** carrying(): the name of the shelf this drone carries, or null. A read. */
  carrying(drone: number): string | null {
    const d = this.drone(drone);
    return d.carrying >= 0 ? this.shelves[d.carrying]!.name : null;
  }

  neighbors(drone: number): Neighbor[] {
    this.drone(drone);
    const x = this.xs[drone]!;
    const y = this.ys[drone]!;
    const found: number[] = [];
    // Only live robots: the dead (fried, out of memory, or taken by the level) say nothing and aren't listed.
    this.hash.queryChebyshev(x, y, this.level.config.comm.range, this.xs, this.ys, (j) => {
      if (j !== drone && this.alive(j)) found.push(j);
    });
    found.sort((a, b) => a - b); // index order == id order
    return found.map((j) => {
      const dx = this.xs[j]! - x;
      const dy = this.ys[j]! - y;
      const o = this.drones[j]!;
      const n: Neighbor = { id: o.id, dx, dy, dist: Math.max(Math.abs(dx), Math.abs(dy)), data: o.inbox };
      if (this.hasCarrying) n.carrying = o.carrying >= 0;
      return n;
    });
  }

  /** sense(): what is physically within sensorRange (Chebyshev) of the robot, its
   *  own cell included: a "wall" for each fixture cell, a "pallet" for each pallet,
   *  a "shelf" (with its name) for each resting shelf, a "station" for each station,
   *  an "edge" for each cell beyond the map. Free cells, robots and carried shelves
   *  aren't listed (neighbors() is how robots see each other, and says which carry
   *  a shelf). Sorted by dy, then dx, from (-r, -r) to (r, r): the order of the
   *  grid's rows. A read, so it works in setup too. */
  sense(drone: number): SenseEntry[] {
    this.drone(drone);
    const x = this.xs[drone]!;
    const y = this.ys[drone]!;
    const { grid, blocked, stationAt, sensorRange: r } = this.level;
    const out: SenseEntry[] = [];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const cx = x + dx;
        const cy = y + dy;
        if (!grid.inBounds(cx, cy)) out.push({ kind: "edge", dx, dy });
        else {
          const k = grid.index(cx, cy);
          const b = blocked[k];
          if (b === CELL_WALL) out.push({ kind: "wall", dx, dy });
          else if (b === CELL_PALLET) out.push({ kind: "pallet", dx, dy });
          else if (this.restingAt[k]) out.push({ kind: "shelf", dx, dy, name: this.shelves[this.restingAt[k]! - 1]!.name });
          else if (stationAt[k]) out.push({ kind: "station", dx, dy });
        }
      }
    }
    return out;
  }

  /** route(x, y, avoid): the autopilot's path planner (src/engine/route.ts). First
   *  steps on a shortest way from the robot's cell to (x, y), going round the map's
   *  walls (the floor plan the autopilot is given) and the cells in `avoid` (flat:
   *  x0, y0, x1, y1, ...; off-map cells are ignored). Anything placed on the floor,
   *  pallets and shelves, and other robots, is not avoided unless listed: the robot
   *  has to sense it (2-1 Night shift) and say so. The target and the robot's own cell
   *  are never avoided. A target that is a wall has no way: []. A read, so it works
   *  in setup too. */
  route(drone: number, x: number, y: number, avoid: readonly number[]): RouteResult {
    const { grid, blocked } = this.level;
    if (!grid.inBounds(x, y)) throw new HostError(`route(x, y): (${x}, ${y}) is off the map, which is ${grid.width} x ${grid.height} (x 0 to ${grid.width - 1}, y 0 to ${grid.height - 1})`);
    this.drone(drone);
    const t = grid.index(x, y);
    if (blocked[t] === CELL_WALL) return { steps: [], explored: 0 };
    if (this.routeScratch.length !== grid.cellCount) this.routeScratch = new Uint8Array(grid.cellCount);
    const solid = this.routeScratch;
    for (let k = 0; k < solid.length; k++) solid[k] = blocked[k] === CELL_WALL ? 1 : 0;
    for (let i = 0; i + 1 < avoid.length; i += 2) if (grid.inBounds(avoid[i]!, avoid[i + 1]!)) solid[grid.index(avoid[i]!, avoid[i + 1]!)] = 1;
    return routeSteps(grid.width, grid.height, this.xs[drone]!, this.ys[drone]!, x, y, solid);
  }

  broadcast(drone: number, key: string, value: DroneValue): void {
    const d = this.drone(drone);
    this.noActionInSetup("broadcast", drone);
    const { maxKeyLength, maxValueBytes, maxKeys } = this.level;
    if (typeof key !== "string" || key.length < 1 || key.length > maxKeyLength) {
      throw new HostError(`broadcast key must be a string of 1-${maxKeyLength} characters`);
    }
    const bad = nonFinite(value);
    if (bad) throw new HostError(`can't broadcast ${bad[0]}: the value for \`${key}\` ${bad[1] ? `has ${bad[0]} at \`${bad[1]}\`` : `is ${bad[0]}`}, and JSON would send it as null. Check the arithmetic that produced it`);
    let json: string | undefined;
    try {
      json = JSON.stringify(value === undefined ? null : value);
    } catch {
      throw new HostError("broadcast value cannot be serialised (cyclic?)");
    }
    if (json === undefined) throw new HostError("broadcast value cannot be serialised");
    const bytes = utf8Length(json);
    if (bytes > maxValueBytes) throw new HostError(broadcastTooLarge(key, json, bytes, maxValueBytes));
    if (!d.outbox.has(key) && d.outbox.size >= maxKeys) throw new HostError(broadcastTooManyKeys(key, [...d.outbox.keys()], maxKeys));
    d.outbox.set(key, deepFreeze(JSON.parse(json) as DroneValue));
  }

  light(drone: number, r: number, g: number, b: number): void {
    const d = this.drone(drone);
    this.noActionInSetup("light", drone);
    // Out-of-range numbers are clamped; anything else (a missing colour, e.g. a
    // plan row without r, g, b, reads undefined in JS) is an error at the call.
    for (const [name, v] of [["r", r], ["g", g], ["b", b]] as const) {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new HostError(`light(r, g, b) expects three numbers from 0 to 255, but ${name} is ${typeof v === "number" && !Number.isNaN(v) ? String(v) : "not a number"}`);
    }
    d.led = [clampByte(r), clampByte(g), clampByte(b)];
  }

  status(drone: number, label: string): void {
    this.noActionInSetup("status", drone);
    this.drone(drone).status = String(label ?? "").slice(0, MAX_STATUS);
  }

  callSite(drone: number, line: number | null, fn: string): void {
    const d = this.drones[drone];
    if (!d) return;
    d.callLine = line;
    d.callFn = fn;
  }

  log(drone: number, text: string): void {
    this.drone(drone).log.push({ tick: this.cur, text: String(text).slice(0, MAX_LOG_TEXT) });
  }

  // ---------------------------------------------------------------- outputs

  /** FNV-1a over tick, drone ids, positions, LEDs and alive/fried state. */
  hashState(): number {
    const h = new Fnv1a();
    h.int(this.tick).int(this.drones.length);
    for (let i = 0; i < this.drones.length; i++) {
      const d = this.drones[i]!;
      h.int(d.id).int(this.xs[i]!).int(this.ys[i]!);
      h.int(d.led[0]).int(d.led[1]).int(d.led[2]);
      h.int(d.state === "fried" ? 1 : d.lost ? 3 : d.state === "dead" ? 2 : 0);
    }
    for (const sh of this.shelves) h.int(sh.x).int(sh.y).int(sh.carriedBy);
    for (const o of this.orders) h.int(o.picked ? 1 : 0).int(o.done ? 1 : 0);
    return h.digest();
  }

  goalState(): GoalState {
    return this.goal ? this.goal.state() : noGoalState();
  }

  snapshot(): WorldSnapshot {
    const n = this.drones.length;
    const drones: DroneSnapshot[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const d = this.drones[i]!;
      drones[i] = {
        id: d.id,
        x: this.xs[i]!,
        y: this.ys[i]!,
        mdx: d.movedX,
        mdy: d.movedY,
        idx: d.reqX,
        idy: d.reqY,
        led: [d.led[0], d.led[1], d.led[2]],
        status: d.status,
        alive: this.alive(i),
        lastError: d.lastError,
        lastOverride: d.lastOverride,
      };
      if (!d.booted && this.alive(i)) drones[i]!.booting = true;
      if (d.lost) drones[i]!.lost = { ...d.lost };
      if (d.carrying >= 0) drones[i]!.carrying = this.shelves[d.carrying]!.name;
    }
    const links: number[] = [];
    let truncated = false;
    const r = this.level.config.comm.range;
    outer: for (let i = 0; i < n; i++) {
      if (!this.alive(i)) continue;
      const found: number[] = [];
      this.hash.queryChebyshev(this.xs[i]!, this.ys[i]!, r, this.xs, this.ys, (j) => {
        if (j > i && this.alive(j)) found.push(j);
      });
      found.sort((a, b) => a - b);
      for (const j of found) {
        if (links.length >= this.maxLinks * 2) {
          truncated = true;
          break outer;
        }
        links.push(i, j);
      }
    }
    const { grid } = this.level;
    return {
      tick: this.tick,
      width: grid.width,
      height: grid.height,
      obstacles: this.obstaclesFlat,
      ...(this.palletsFlat.length ? { pallets: this.palletsFlat } : {}),
      ...(this.level.chassis === "ground" ? { chassis: "ground" as const } : {}),
      ...(this.hasSense ? { sensorRange: this.level.sensorRange } : {}),
      ...(this.shelves.length ? { shelves: this.shelves.map((sh): ShelfSnapshot => ({ name: sh.name, x: sh.x, y: sh.y, hx: sh.hx, hy: sh.hy, carriedBy: sh.carriedBy < 0 ? null : sh.carriedBy })) } : {}),
      ...(this.stationsFlat.length ? { stations: this.stationsFlat } : {}),
      ...(this.orders.length ? { orders: this.goalView.orders() as OrderState[] } : {}),
      drones,
      links,
      linksTruncated: truncated,
      commRange: r,
      crash: this.outcome?.kind === "crash" ? this.outcome.crashes : null,
      outcome: this.outcome,
      goal: this.goalState(),
      stats: { ...this.stats },
      ...(this.level.config.failures?.length ? { failures: this.failureLog.map((f) => ({ ...f, drones: [...f.drones], cells: f.cells.map((c) => ({ ...c })) })) } : {}),
    };
  }

  inspect(id: number): DroneInspect | null {
    const i = id;
    const d = this.drones[i];
    if (!d) return null;
    let globals: { [name: string]: DroneValue } = {};
    let constants: string[] | undefined;
    let memoryUsed = 0;
    try {
      globals = d.vm.inspectGlobals();
      constants = d.vm.constantGlobals?.();
      memoryUsed = d.vm.memoryUsed();
    } catch (e) {
      globals = { "<error>": String(e) };
    }
    const broadcasts: { [key: string]: DroneValue } = {};
    for (const k of [...d.outbox.keys()].sort()) broadcasts[k] = d.outbox.get(k)!;
    return {
      id: d.id,
      x: this.xs[i]!,
      y: this.ys[i]!,
      status: d.status,
      led: [d.led[0], d.led[1], d.led[2]],
      alive: this.alive(i),
      intent: { dx: d.reqX, dy: d.reqY },
      vmState: d.state,
      ...(d.bootTick > 1 ? { bootTick: d.bootTick, booting: !d.booted } : {}),
      ...(d.lost ? { lost: { ...d.lost } } : {}),
      ...(this.hasSense && !d.lost ? { sensed: this.sense(i) } : {}),
      ...(this.hasCarrying ? { carrying: this.carrying(i) } : {}),
      lastError: d.lastError,
      events: d.events.toArray(),
      log: d.log.toArray(),
      globals,
      ...(constants?.length ? { constants } : {}),
      memoryUsed,
      instructionsLastTick: d.instructionsLastTick,
      broadcasts,
      lastEnd: d.lastEnd,
      ...this.inspectDebug(i),
    };
  }

  /** Debugger eval: `expr` as drone `id`, which must be the one paused. Changes nothing
   *  (DroneVM.evaluate), so the run goes on exactly as it would have. */
  evaluate(id: number, expr: string): EvalResult {
    const d = this.drones[id];
    if (!d) return { ok: false, error: `no drone #${id}` };
    if (this.pausedAt?.index !== id) return { ok: false, error: "eval works while this drone is paused" };
    if (!d.vm.evaluate) return { ok: false, error: "this runtime has no eval" };
    try {
      return d.vm.evaluate(expr);
    } catch (e) {
      return { ok: false, error: `internal engine error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /** Debugger fields of inspect(): stack and locals while suspended, mid-tick intent. */
  private inspectDebug(i: number): Pick<DroneInspect, "callStack" | "locals" | "tickIntent" | "paused"> {
    const d = this.drones[i]!;
    const out: Pick<DroneInspect, "callStack" | "locals" | "tickIntent" | "paused"> = {};
    if (this.inTick) {
      const ran = i < this.inTick.next || this.pausedAt?.index === i;
      out.tickIntent = ran ? { dx: d.ix, dy: d.iy } : null;
    }
    out.paused = this.pausedAt?.index === i ? this.paused : null;
    if (d.vm.getLocals && (out.paused || d.state === "suspended")) {
      try {
        out.callStack = d.vm.getCallStack?.() ?? [];
        out.locals = d.vm.getLocals();
      } catch (e) {
        out.locals = [{ frame: 0, name: "<error>", value: String(e), kind: "local" }];
      }
    }
    return out;
  }
}
