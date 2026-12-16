// Level validation and normalisation, plus spawn placement.

import type { Cell, LevelConfig, OnError, Rect } from "./types";
import { keyframesOf, validateGoal } from "./goals";
import { validatePlan } from "./plan";
import { Xoshiro128ss } from "./prng";

export class LevelError extends Error {}

export const DEFAULT_MAX_KEY_LENGTH = 32;
export const DEFAULT_MAX_VALUE_BYTES = 256;
export const DEFAULT_MAX_KEYS = 16;

/** Map geometry. All cell <-> index maths lives here so a z layer is a local change. */
export class Grid {
  readonly cellCount: number;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.cellCount = width * height;
  }
  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }
  index(x: number, y: number): number {
    return y * this.width + x;
  }
  cellOf(index: number): Cell {
    return { x: index % this.width, y: Math.floor(index / this.width) };
  }
}

export interface NormalizedLevel {
  config: LevelConfig;
  grid: Grid;
  /** 1 = obstacle, indexed by grid.index. */
  blocked: Uint8Array;
  /** Obstacle cells in ascending index order. */
  obstacleCells: Cell[];
  maxKeyLength: number;
  maxValueBytes: number;
  maxKeys: number;
  /** config.onError with its default ("end") applied. */
  onError: OnError;
}

function isInt(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n);
}

function checkRect(r: Rect, what: string): void {
  if (!isInt(r.x) || !isInt(r.y) || !isInt(r.w) || !isInt(r.h) || r.w < 0 || r.h < 0) {
    throw new LevelError(`${what}: rect must have integer x, y and non-negative w, h`);
  }
}

export function normalizeLevel(config: LevelConfig): NormalizedLevel {
  const { width, height } = config;
  if (!isInt(width) || !isInt(height) || width < 1 || height < 1) throw new LevelError("map width/height must be positive integers");
  if (width * height > 4_000_000) throw new LevelError("map too large");
  const grid = new Grid(width, height);

  if (!isInt(config.droneCount) || config.droneCount < 0) throw new LevelError("droneCount must be a non-negative integer");

  const comm = config.comm;
  if (!isInt(comm.range) || comm.range < 2) throw new LevelError("comm.range must be an integer >= 2 (collisions must be avoidable with local information)");
  if (comm.latency !== 1) throw new LevelError("comm.latency: only 1 tick is supported for now");
  const maxKeyLength = comm.maxKeyLength ?? DEFAULT_MAX_KEY_LENGTH;
  const maxValueBytes = comm.maxValueBytes ?? DEFAULT_MAX_VALUE_BYTES;
  const maxKeys = comm.maxKeys ?? DEFAULT_MAX_KEYS;
  for (const [k, v] of [["maxKeyLength", maxKeyLength], ["maxValueBytes", maxValueBytes], ["maxKeys", maxKeys]] as const) {
    if (!isInt(v) || v < 1) throw new LevelError(`comm.${k} must be a positive integer`);
  }

  if (config.moveMode === "8way") throw new LevelError('moveMode "8way" is not implemented yet (diagonal corner-cutting rules are still open)');
  if (config.moveMode !== "4way") throw new LevelError(`unknown moveMode ${String(config.moveMode)}`);

  const onError = config.onError ?? "end";
  if (onError !== "end" && onError !== "skip" && onError !== "fry") throw new LevelError(`onError must be "end", "skip" or "fry"`);
  if (!isInt(config.maxTicks) || config.maxTicks < 1) throw new LevelError("maxTicks must be a positive integer");

  const vm = config.vm;
  if (!isInt(vm.instructionBudget) || vm.instructionBudget < 1) throw new LevelError("vm.instructionBudget must be a positive integer");
  if (vm.budgetMode !== "abort" && vm.budgetMode !== "yield") throw new LevelError('vm.budgetMode must be "abort" or "yield"');
  if (!isInt(vm.memoryCap) || vm.memoryCap < 1) throw new LevelError("vm.memoryCap must be a positive integer");

  if (config.goal) {
    try {
      validateGoal(config.goal, width, height);
    } catch (e) {
      throw new LevelError((e as Error).message);
    }
    // Assigned picture cells must name drones that exist.
    for (const k of keyframesOf(config.goal)) {
      if (k.predicate.type !== "picture") continue;
      for (const c of k.predicate.cells) {
        if (c.drone !== undefined && c.drone >= config.droneCount) {
          throw new LevelError(`goal: picture cell (${c.x}, ${c.y}) is assigned to drone ${c.drone}, but there are only ${config.droneCount} drones (ids 0-${config.droneCount - 1})`);
        }
      }
    }
  }
  if (config.plan !== undefined) {
    try {
      validatePlan(config.plan);
    } catch (e) {
      throw new LevelError((e as Error).message);
    }
  }

  if (config.boot !== undefined) {
    const b = config.boot;
    if (!Array.isArray(b) || b.length !== config.droneCount) throw new LevelError(`boot must list one boot tick per drone (${config.droneCount})`);
    for (const [i, t] of b.entries()) if (!isInt(t) || t < 1) throw new LevelError(`boot[${i}] must be an integer tick >= 1 (1: boots before tick 1, as usual)`);
  }

  const blocked = new Uint8Array(grid.cellCount);
  for (const c of config.obstacles ?? []) {
    if (!isInt(c.x) || !isInt(c.y) || !grid.inBounds(c.x, c.y)) throw new LevelError(`obstacle (${c.x}, ${c.y}) is off the map`);
    blocked[grid.index(c.x, c.y)] = 1;
  }
  for (const r of config.walls ?? []) {
    checkRect(r, "wall");
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        if (!grid.inBounds(x, y)) throw new LevelError(`wall cell (${x}, ${y}) is off the map`);
        blocked[grid.index(x, y)] = 1;
      }
    }
  }
  const obstacleCells: Cell[] = [];
  for (let i = 0; i < blocked.length; i++) if (blocked[i]) obstacleCells.push(grid.cellOf(i));

  return { config, grid, blocked, obstacleCells, maxKeyLength, maxValueBytes, maxKeys, onError };
}

/** Place config.droneCount drones. Deterministic from rng. Result index i = drone index i. */
const MAX_SPAWN_ATTEMPTS = 1000;

/** True when every cell can reach every other through hops of Chebyshev distance <= range. */
export function commConnected(cells: Cell[], range: number): boolean {
  if (cells.length === 0) return true;
  const seen = new Uint8Array(cells.length);
  const queue = [0];
  seen[0] = 1;
  let reached = 1;
  while (queue.length > 0) {
    const a = cells[queue.pop()!]!;
    for (let j = 0; j < cells.length; j++) {
      if (seen[j]) continue;
      const b = cells[j]!;
      if (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= range) {
        seen[j] = 1;
        reached++;
        queue.push(j);
      }
    }
  }
  return reached === cells.length;
}

export function placeSpawns(level: NormalizedLevel, rng: Xoshiro128ss): Cell[] {
  const { config, grid, blocked } = level;
  const n = config.droneCount;
  const spawn = config.spawn;
  if (spawn.mode === "fixed") {
    if (spawn.cells.length !== n) throw new LevelError(`fixed spawn lists ${spawn.cells.length} cells for ${n} drones`);
    const used = new Uint8Array(grid.cellCount);
    return spawn.cells.map((c) => {
      if (!isInt(c.x) || !isInt(c.y) || !grid.inBounds(c.x, c.y)) throw new LevelError(`spawn (${c.x}, ${c.y}) is off the map`);
      const i = grid.index(c.x, c.y);
      if (blocked[i]) throw new LevelError(`spawn (${c.x}, ${c.y}) is an obstacle`);
      if (used[i]) throw new LevelError(`spawn (${c.x}, ${c.y}) is used twice`);
      used[i] = 1;
      return { x: c.x, y: c.y };
    });
  }
  if (spawn.mode === "random_in_zone") {
    // Candidate cells in ascending index order (zones may overlap; dedupe).
    const mark = new Uint8Array(grid.cellCount);
    for (const r of spawn.zones) {
      checkRect(r, "spawn zone");
      for (let y = Math.max(0, r.y); y < Math.min(grid.height, r.y + r.h); y++) {
        for (let x = Math.max(0, r.x); x < Math.min(grid.width, r.x + r.w); x++) {
          const i = grid.index(x, y);
          if (!blocked[i]) mark[i] = 1;
        }
      }
    }
    const candidates: number[] = [];
    for (let i = 0; i < mark.length; i++) if (mark[i]) candidates.push(i);
    if (candidates.length < n) throw new LevelError(`spawn zones have ${candidates.length} free cells for ${n} drones`);
    const draw = (): Cell[] => {
      // Partial Fisher-Yates: the first n entries become the picks.
      for (let k = 0; k < n; k++) {
        const j = k + rng.nextInt(candidates.length - k);
        const t = candidates[k]!;
        candidates[k] = candidates[j]!;
        candidates[j] = t;
      }
      return candidates.slice(0, n).map((i) => grid.cellOf(i));
    };
    if (!spawn.connected) return draw();
    for (let attempt = 0; attempt < MAX_SPAWN_ATTEMPTS; attempt++) {
      const cells = draw();
      if (commConnected(cells, config.comm.range)) return cells;
    }
    throw new LevelError(`could not place a comm-connected swarm in ${MAX_SPAWN_ATTEMPTS} attempts; make the spawn zone denser`);
  }
  throw new LevelError(`unknown spawn mode ${(spawn as { mode: string }).mode}`);
}
