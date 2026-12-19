// Goal predicates, keyframe sequences and checkpoint tracking.
//
// Semantics (see docs/design.md, "M2: levels, goals and scoring"):
// - A goal is a predicate that must hold for `holdTicks` consecutive ticks.
// - A "sequence" goal is an ordered list of keyframes; each keyframe is a
//   predicate with its own hold. Keyframe k is only evaluated once keyframe
//   k-1 has been held; it is evaluated from the tick after that. Every
//   keyframe is a checkpoint. A plain goal is a sequence of one.
// - Fried and memory-dead drones are ignored by every predicate (they are
//   obstacles, not performers); a target cell occupied by one is not filled.
//   So are drones the level took out (LevelConfig.failures): they have vanished.
// - A picture cell without a `color` (colourless cell) is filled by its
//   occupant whatever the LED shows.
// - A picture cell with a `drone` id (assigned cell) is filled only by that
//   drone; a wrong drone there does not count (and must be dark, like any
//   drone that fills no cell).
//
// Pure functions over a read-only view of the world: no clocks, no randomness.

import type { GoalConfig, GoalPredicate, GoalState, OrderState, PictureCell, Rect, RGB, WrongDrone } from "./types";

export class GoalError extends Error {}

/** Per-channel tolerance when matching an LED to a target colour. */
export const DEFAULT_COLOR_TOLERANCE = 40;
/** An LED whose every channel is <= this counts as "dark". */
export const DEFAULT_DARK_MAX = 16;

/** What goal evaluation needs from the world. Index i is drone id i (ids are 0-based). */
export interface GoalView {
  readonly n: number;
  readonly width: number;
  readonly height: number;
  readonly xs: Int32Array;
  readonly ys: Int32Array;
  alive(i: number): boolean;
  led(i: number): RGB;
  /** True if the comm graph over live drones is connected. */
  commConnected(live: number[]): boolean;
  /** The run's orders and their progress (LevelConfig.orders; none: empty). */
  orders(): readonly OrderState[];
}

/** "orders": every order is done (sticky: a done order stays done). */
function ordersMet(orders: readonly OrderState[]): boolean {
  return orders.length > 0 && orders.every((o) => o.done);
}

// ---------------------------------------------------------------- validation

function isInt(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n);
}

function checkRect(r: Rect, what: string): void {
  if (!r || !isInt(r.x) || !isInt(r.y) || !isInt(r.w) || !isInt(r.h) || r.w < 0 || r.h < 0) {
    throw new GoalError(`${what}: rect must have integer x, y and non-negative w, h`);
  }
}

function checkColor(c: unknown, what: string): void {
  if (!Array.isArray(c) || c.length !== 3 || !c.every((v) => isInt(v) && v >= 0 && v <= 255)) {
    throw new GoalError(`${what}: colour must be [r, g, b] with integers 0-255`);
  }
}

function validatePredicate(p: GoalPredicate, width: number, height: number, where: string, nested: boolean): void {
  switch (p?.type) {
    case "cluster":
      if (!isInt(p.size) || p.size < 1) throw new GoalError(`${where}: cluster size must be a positive integer`);
      return;
    case "connected":
    case "ledUniform":
    case "orders":
      return;
    case "inZone":
      checkRect(p.zone, `${where} zone`);
      return;
    case "picture": {
      if (!Array.isArray(p.cells) || p.cells.length === 0) throw new GoalError(`${where}: picture needs at least one cell`);
      const seen = new Set<number>();
      const assigned = new Set<number>();
      for (const c of p.cells) {
        if (!isInt(c.x) || !isInt(c.y) || c.x < 0 || c.y < 0 || c.x >= width || c.y >= height) {
          throw new GoalError(`${where}: picture cell (${c.x}, ${c.y}) is off the map`);
        }
        const k = c.y * width + c.x;
        if (seen.has(k)) throw new GoalError(`${where}: picture cell (${c.x}, ${c.y}) is listed twice`);
        seen.add(k);
        if (c.color !== undefined) checkColor(c.color, `${where} cell (${c.x}, ${c.y})`);
        if (c.drone !== undefined) {
          if (!isInt(c.drone) || c.drone < 0) throw new GoalError(`${where}: picture cell (${c.x}, ${c.y}): drone must be a drone id (an integer from 0)`);
          if (assigned.has(c.drone)) throw new GoalError(`${where}: drone ${c.drone} is assigned to two picture cells`);
          assigned.add(c.drone);
        }
      }
      if (p.tolerance !== undefined && (!isInt(p.tolerance) || p.tolerance < 0 || p.tolerance > 255)) {
        throw new GoalError(`${where}: tolerance must be an integer 0-255`);
      }
      if (p.darkMax !== undefined && (!isInt(p.darkMax) || p.darkMax < 0 || p.darkMax > 255)) {
        throw new GoalError(`${where}: darkMax must be an integer 0-255`);
      }
      if (p.frame !== undefined) checkRect(p.frame, `${where} frame`);
      return;
    }
    case "sequence": {
      if (nested) throw new GoalError(`${where}: sequences cannot be nested`);
      if (!Array.isArray(p.keyframes) || p.keyframes.length === 0) throw new GoalError(`${where}: sequence needs at least one keyframe`);
      p.keyframes.forEach((k, i) => {
        if (k.holdTicks !== undefined && (!isInt(k.holdTicks) || k.holdTicks < 1)) {
          throw new GoalError(`${where} keyframe ${i + 1}: holdTicks must be a positive integer`);
        }
        validatePredicate(k.predicate, width, height, `${where} keyframe ${i + 1}`, true);
      });
      return;
    }
    default:
      throw new GoalError(`${where}: unknown goal predicate ${String((p as { type?: unknown })?.type)}`);
  }
}

export function validateGoal(goal: GoalConfig, width: number, height: number): void {
  if (!isInt(goal.holdTicks) || goal.holdTicks < 1) throw new GoalError("goal.holdTicks must be a positive integer");
  validatePredicate(goal.predicate, width, height, "goal", false);
}

/** The goal as a list of keyframes (a plain goal is one keyframe). */
export interface ResolvedKeyframe {
  predicate: GoalPredicate;
  holdTicks: number;
  label?: string;
}

export function keyframesOf(goal: GoalConfig): ResolvedKeyframe[] {
  const p = goal.predicate;
  if (p.type === "sequence") return p.keyframes.map((k) => ({ predicate: k.predicate, holdTicks: k.holdTicks ?? goal.holdTicks, label: k.label }));
  return [{ predicate: p, holdTicks: goal.holdTicks }];
}

// ---------------------------------------------------------------- predicates

export function isDark(led: RGB, darkMax = DEFAULT_DARK_MAX): boolean {
  return led[0] <= darkMax && led[1] <= darkMax && led[2] <= darkMax;
}

export function colorMatches(led: RGB, want: RGB, tolerance = DEFAULT_COLOR_TOLERANCE): boolean {
  return Math.abs(led[0] - want[0]) <= tolerance && Math.abs(led[1] - want[1]) <= tolerance && Math.abs(led[2] - want[2]) <= tolerance;
}

function inRect(x: number, y: number, r: Rect): boolean {
  return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
}

/** How far a picture is from being met. */
export interface PictureProgress {
  met: boolean;
  /** Target cells holding the right drone (if assigned) showing (about) the
   *  right colour (if the cell has one). */
  filled: number;
  /** Assigned cells held by another live drone (capped at MAX_WRONG_REPORTED). */
  wrongDrone: WrongDrone[];
}

export const MAX_WRONG_REPORTED = 16;

/** Picture: every target cell holds a live drone, showing (about) the cell's
 *  colour where the cell has one (a colourless cell takes any LED), and the
 *  assigned drone where the cell names one; every other live drone inside the
 *  frame (default: the whole map) is dark. A drone on someone else's cell is
 *  "other": it must be dark too. */
export function pictureProgress(p: Extract<GoalPredicate, { type: "picture" }>, v: GoalView, live: number[]): PictureProgress {
  const occupant = new Map<number, number>();
  for (const i of live) occupant.set(v.ys[i]! * v.width + v.xs[i]!, i);
  const tol = p.tolerance ?? DEFAULT_COLOR_TOLERANCE;
  const used = new Set<number>();
  let filled = 0;
  const wrongDrone: WrongDrone[] = [];
  for (const c of p.cells) {
    const i = occupant.get(c.y * v.width + c.x);
    if (i === undefined) continue;
    if (c.drone !== undefined && i !== c.drone) {
      if (wrongDrone.length < MAX_WRONG_REPORTED) wrongDrone.push({ x: c.x, y: c.y, want: c.drone, have: i });
      continue;
    }
    if (c.color !== undefined && !colorMatches(v.led(i), c.color, tol)) continue;
    used.add(i);
    filled++;
  }
  let met = filled === p.cells.length;
  if (met) {
    const darkMax = p.darkMax ?? DEFAULT_DARK_MAX;
    for (const i of live) {
      if (used.has(i)) continue;
      if (p.frame && !inRect(v.xs[i]!, v.ys[i]!, p.frame)) continue;
      if (!isDark(v.led(i), darkMax)) {
        met = false;
        break;
      }
    }
  }
  return { met, filled, wrongDrone };
}

function livingIndices(v: GoalView): number[] {
  const live: number[] = [];
  for (let i = 0; i < v.n; i++) if (v.alive(i)) live.push(i);
  return live;
}

export function evalPredicate(p: GoalPredicate, v: GoalView): boolean {
  if (p.type === "orders") return ordersMet(v.orders());
  const live = livingIndices(v);
  if (live.length === 0) return false;
  switch (p.type) {
    case "cluster": {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const i of live) {
        x0 = Math.min(x0, v.xs[i]!);
        x1 = Math.max(x1, v.xs[i]!);
        y0 = Math.min(y0, v.ys[i]!);
        y1 = Math.max(y1, v.ys[i]!);
      }
      return x1 - x0 < p.size && y1 - y0 < p.size;
    }
    case "inZone":
      return live.every((i) => inRect(v.xs[i]!, v.ys[i]!, p.zone));
    case "ledUniform": {
      const [r, g, b] = v.led(live[0]!);
      return live.every((i) => {
        const l = v.led(i);
        return l[0] === r && l[1] === g && l[2] === b;
      });
    }
    case "connected":
      return v.commConnected(live);
    case "picture":
      return pictureProgress(p, v, live).met;
    case "sequence":
      throw new GoalError("evalPredicate: a sequence is tracked by GoalTracker, not evaluated directly");
  }
}

// ---------------------------------------------------------------- tracking

/** Steps through the keyframes of a goal, one evaluation per tick. */
export class GoalTracker {
  private readonly frames: ResolvedKeyframe[];
  /** Index of the keyframe being worked on (== frames.length once done). */
  private k = 0;
  private heldFor = 0;
  private met = false;
  private readonly reached: number[] = [];
  /** Picture keyframes: progress at the last evaluation. */
  private progress: PictureProgress | null = null;
  /** "orders" keyframes: the orders at the last evaluation. */
  private orderProgress: OrderState[] | null = null;

  constructor(goal: GoalConfig) {
    this.frames = keyframesOf(goal);
  }

  get done(): boolean {
    return this.k >= this.frames.length;
  }

  /** The tick checkpoint `n` (1 = the first keyframe) was reached on, or null if not yet. */
  reachedAt(n: number): number | null {
    return this.reached[n - 1] ?? null;
  }

  /** Evaluate once for tick `tick`. Returns true when the final keyframe completes this tick. */
  update(v: GoalView, tick: number): boolean {
    if (this.done) return false;
    const f = this.frames[this.k]!;
    if (f.predicate.type === "picture") {
      const live = livingIndices(v);
      this.progress = live.length ? pictureProgress(f.predicate, v, live) : { met: false, filled: 0, wrongDrone: [] };
      this.met = this.progress.met;
    } else {
      this.progress = null;
      this.met = evalPredicate(f.predicate, v);
    }
    this.orderProgress = f.predicate.type === "orders" ? v.orders().map((o) => ({ ...o })) : null;
    this.heldFor = this.met ? this.heldFor + 1 : 0;
    if (this.heldFor >= f.holdTicks) {
      this.reached.push(tick);
      this.k++;
      if (this.done) return true;
      this.heldFor = 0;
      this.met = false;
      this.progress = null;
    }
    return false;
  }

  state(): GoalState {
    const idx = Math.min(this.k, this.frames.length - 1);
    const f = this.frames[idx]!;
    const targets: PictureCell[] | null = f.predicate.type === "picture" ? f.predicate.cells : null;
    const frame: Rect | null = f.predicate.type === "picture" ? (f.predicate.frame ?? null) : null;
    return {
      defined: true,
      met: this.met,
      heldFor: this.heldFor,
      holdTicks: f.holdTicks,
      checkpoint: this.reached.length,
      checkpoints: this.frames.length,
      checkpointTicks: [...this.reached],
      keyframe: idx,
      label: f.label ?? null,
      targets,
      frame,
      ...(targets ? { filled: this.progress?.filled ?? 0, wrongDrone: this.progress ? [...this.progress.wrongDrone] : [] } : {}),
      ...(f.predicate.type === "orders" ? { orders: (this.orderProgress ?? []).map((o) => ({ ...o })) } : {}),
    };
  }
}

export function noGoalState(): GoalState {
  return { defined: false, met: false, heldFor: 0, holdTicks: 0, checkpoint: 0, checkpoints: 0, checkpointTicks: [], keyframe: 0, label: null, targets: null, frame: null };
}

/** "checkpoint 2/4 at tick 180" style text. */
export function describeCheckpoints(g: GoalState): string {
  if (!g.defined) return "no goal";
  if (g.checkpoint === 0) return `checkpoint 0/${g.checkpoints}`;
  return `checkpoint ${g.checkpoint}/${g.checkpoints} at tick ${g.checkpointTicks[g.checkpoint - 1]}`;
}
