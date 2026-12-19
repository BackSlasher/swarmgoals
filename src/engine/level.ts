// Level validation and normalisation, plus spawn placement.

import { apiConfigError } from "./api";
import type { Cell, Chassis, LevelConfig, OnError, Rect, ShelfConfig } from "./types";
import { keyframesOf, validateGoal } from "./goals";
import { validatePlan } from "./plan";
import { Xoshiro128ss } from "./prng";

export class LevelError extends Error {}

export const DEFAULT_MAX_KEY_LENGTH = 32;
export const DEFAULT_MAX_VALUE_BYTES = 256;
export const DEFAULT_MAX_KEYS = 16;
/** sense()'s default range (Chebyshev radius). */
export const DEFAULT_SENSOR_RANGE = 2;

/** Codes of NormalizedLevel.blocked: what stands in a cell that no robot may enter. */
export const CELL_WALL = 1;
export const CELL_PALLET = 2;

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
  /** Cells no robot may enter, indexed by grid.index: 0 = free, CELL_WALL (the
   *  fixture layer: obstacles and walls) or CELL_PALLET (the object layer). The
   *  move resolver treats any non-zero as an obstacle. */
  blocked: Uint8Array;
  /** Obstacle (fixture) cells in ascending index order. */
  obstacleCells: Cell[];
  /** Pallet cells (the object layer) in ascending index order. */
  palletCells: Cell[];
  /** Shelves (the object layer) as configured: each starts in its home cell. */
  shelves: ShelfConfig[];
  /** 1 = a station (a fixture robots may drive onto), indexed by grid.index. */
  stationAt: Uint8Array;
  /** Station cells in ascending index order. */
  stationCells: Cell[];
  /** config.orders with defaults applied. */
  orders: { shelf: string; pick: number }[];
  /** config.chassis with its default ("air") applied. */
  chassis: Chassis;
  /** config.sensorRange with its default applied. */
  sensorRange: number;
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

  const chassis = config.chassis ?? "air";
  if (chassis !== "air" && chassis !== "ground") throw new LevelError(`chassis must be "air" or "ground", not ${JSON.stringify(chassis)}`);

  if (config.failures !== undefined) {
    validateFailures(config, grid);
    // The hook for wrecks (roadmap item 8): a ground robot that dies stays in its
    // cell as a wreck, which isn't built yet. Until it is, ground levels can't
    // schedule failures (a quadcopter's vanishing would be the wrong rule).
    if (chassis === "ground" && config.failures.length > 0) throw new LevelError("failures: ground robots leave wrecks when they fail, and wrecks aren't built yet (they arrive with 2-7 Low battery)");
  }

  if (config.api !== undefined) {
    const err = apiConfigError(config.api);
    if (err) throw new LevelError(err);
  }

  // The avoidability rule (docs/design.md, "Movement and conflicts"): a robot must
  // see every cell it could reach next tick, and every cell a robot next to it could.
  const sensorRange = config.sensorRange ?? DEFAULT_SENSOR_RANGE;
  if (!isInt(sensorRange) || sensorRange < 2) throw new LevelError("sensorRange must be an integer >= 2 (collisions must be avoidable with local information)");

  const blocked = new Uint8Array(grid.cellCount);
  for (const c of config.obstacles ?? []) {
    if (!isInt(c.x) || !isInt(c.y) || !grid.inBounds(c.x, c.y)) throw new LevelError(`obstacle (${c.x}, ${c.y}) is off the map`);
    blocked[grid.index(c.x, c.y)] = CELL_WALL;
  }
  for (const r of config.walls ?? []) {
    checkRect(r, "wall");
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        if (!grid.inBounds(x, y)) throw new LevelError(`wall cell (${x}, ${y}) is off the map`);
        blocked[grid.index(x, y)] = CELL_WALL;
      }
    }
  }
  if (config.pallets !== undefined) {
    if (!Array.isArray(config.pallets)) throw new LevelError("pallets must be an array of cells, such as [{\"x\": 2, \"y\": 3}]");
    for (const [i, c] of config.pallets.entries()) {
      if (!c || typeof c !== "object" || !isInt(c.x) || !isInt(c.y)) throw new LevelError(`pallets[${i}] must be a cell {x, y} with integer coordinates`);
      if (!grid.inBounds(c.x, c.y)) throw new LevelError(`pallets[${i}]: (${c.x}, ${c.y}) is off the map`);
      const k = grid.index(c.x, c.y);
      if (blocked[k] === CELL_WALL) throw new LevelError(`pallets[${i}]: (${c.x}, ${c.y}) is a wall`);
      if (blocked[k] === CELL_PALLET) throw new LevelError(`pallets[${i}]: (${c.x}, ${c.y}) already has a pallet`);
      blocked[k] = CELL_PALLET;
    }
    // Pallets aren't in the plan: a robot can only avoid one it can see.
    if (config.pallets.length > 0 && config.api !== undefined && !config.api.includes("sense")) {
      throw new LevelError('pallets: these robots have no sense(), so they can\'t see the pallets; add "sense" to api (collisions must be avoidable with local information)');
    }
  }
  const stationAt = new Uint8Array(grid.cellCount);
  if (config.stations !== undefined) {
    if (!Array.isArray(config.stations)) throw new LevelError("stations must be an array of cells, such as [{\"x\": 6, \"y\": 0}]");
    for (const [i, c] of config.stations.entries()) {
      if (!c || typeof c !== "object" || !isInt(c.x) || !isInt(c.y)) throw new LevelError(`stations[${i}] must be a cell {x, y} with integer coordinates`);
      if (!grid.inBounds(c.x, c.y)) throw new LevelError(`stations[${i}]: (${c.x}, ${c.y}) is off the map`);
      const k = grid.index(c.x, c.y);
      if (blocked[k]) throw new LevelError(`stations[${i}]: (${c.x}, ${c.y}) is ${blocked[k] === CELL_PALLET ? "a pallet" : "a wall"}`);
      if (stationAt[k]) throw new LevelError(`stations[${i}]: (${c.x}, ${c.y}) is listed twice`);
      stationAt[k] = 1;
    }
  }
  const shelves = validateShelves(config, grid, blocked, stationAt);
  const orders = validateOrders(config, shelves, stationAt);
  if (config.goal && keyframesOf(config.goal).some((k) => k.predicate.type === "orders") && orders.length === 0) {
    throw new LevelError('goal: an "orders" goal needs orders (LevelConfig.orders)');
  }
  const stationCells: Cell[] = [];
  for (let i = 0; i < stationAt.length; i++) if (stationAt[i]) stationCells.push(grid.cellOf(i));

  const obstacleCells: Cell[] = [];
  const palletCells: Cell[] = [];
  for (let i = 0; i < blocked.length; i++) {
    if (blocked[i] === CELL_WALL) obstacleCells.push(grid.cellOf(i));
    else if (blocked[i] === CELL_PALLET) palletCells.push(grid.cellOf(i));
  }

  return { config, grid, blocked, obstacleCells, palletCells, shelves, stationAt, stationCells, orders, chassis, sensorRange, maxKeyLength, maxValueBytes, maxKeys, onError };
}

/** Longest shelf name, in characters. */
export const MAX_SHELF_NAME = 16;

/** LevelConfig.shelves: named, each on its own free floor cell (its home). */
function validateShelves(config: LevelConfig, grid: Grid, blocked: Uint8Array, stationAt: Uint8Array): ShelfConfig[] {
  if (config.shelves === undefined) return [];
  if (!Array.isArray(config.shelves)) throw new LevelError('shelves must be an array of {name, x, y}, such as [{"name": "A", "x": 2, "y": 5}]');
  const names = new Set<string>();
  const at = new Map<number, string>();
  const out: ShelfConfig[] = [];
  for (const [i, sh] of config.shelves.entries()) {
    const where = `shelves[${i}]`;
    if (!sh || typeof sh !== "object") throw new LevelError(`${where} must be {name, x, y}`);
    if (typeof sh.name !== "string" || sh.name.trim() === "" || sh.name.length > MAX_SHELF_NAME) throw new LevelError(`${where}.name must be a short text (1-${MAX_SHELF_NAME} characters)`);
    if (names.has(sh.name)) throw new LevelError(`${where}: two shelves are called "${sh.name}"`);
    names.add(sh.name);
    if (!isInt(sh.x) || !isInt(sh.y)) throw new LevelError(`${where} ("${sh.name}") needs integer x and y`);
    if (!grid.inBounds(sh.x, sh.y)) throw new LevelError(`${where} ("${sh.name}"): (${sh.x}, ${sh.y}) is off the map`);
    const k = grid.index(sh.x, sh.y);
    if (blocked[k]) throw new LevelError(`${where} ("${sh.name}"): (${sh.x}, ${sh.y}) is ${blocked[k] === CELL_PALLET ? "a pallet" : "a wall"}`);
    if (stationAt[k]) throw new LevelError(`${where} ("${sh.name}"): (${sh.x}, ${sh.y}) is a station, and a shelf can't rest on one`);
    const other = at.get(k);
    if (other !== undefined) throw new LevelError(`${where} ("${sh.name}"): (${sh.x}, ${sh.y}) is already shelf "${other}"'s home`);
    at.set(k, sh.name);
    out.push({ name: sh.name, x: sh.x, y: sh.y });
  }
  return out;
}

/** LevelConfig.orders: each names a shelf, once; there must be a station to bring it to. */
function validateOrders(config: LevelConfig, shelves: ShelfConfig[], stationAt: Uint8Array): { shelf: string; pick: number }[] {
  if (config.orders === undefined) return [];
  if (!Array.isArray(config.orders)) throw new LevelError('orders must be an array of {shelf, pick?}, such as [{"shelf": "A"}]');
  const names = new Set(shelves.map((s) => s.name));
  const seen = new Set<string>();
  const out: { shelf: string; pick: number }[] = [];
  for (const [i, o] of config.orders.entries()) {
    const where = `orders[${i}]`;
    if (!o || typeof o !== "object" || typeof o.shelf !== "string") throw new LevelError(`${where} must be {shelf, pick?} with a shelf name`);
    if (!names.has(o.shelf)) throw new LevelError(`${where}: there is no shelf called "${o.shelf}"`);
    if (seen.has(o.shelf)) throw new LevelError(`${where}: shelf "${o.shelf}" is ordered twice (repeat orders aren't built yet)`);
    seen.add(o.shelf);
    const pick = o.pick ?? 1;
    if (!isInt(pick) || pick < 1) throw new LevelError(`${where}.pick must be an integer number of ticks >= 1`);
    out.push({ shelf: o.shelf, pick });
  }
  if (out.length > 0 && !stationAt.includes(1)) throw new LevelError("orders: there is no station to bring them to (LevelConfig.stations)");
  return out;
}

/** Longest FailureConfig.cause, in characters. */
export const MAX_FAILURE_CAUSE = 60;

/** LevelConfig.failures: each says exactly one "when" and exactly one "who". */
function validateFailures(config: LevelConfig, grid: Grid): void {
  const fs = config.failures;
  if (!Array.isArray(fs)) throw new LevelError("failures must be an array");
  const checkpoints = config.goal ? keyframesOf(config.goal).length : 0;
  for (const [i, f] of fs.entries()) {
    const where = `failures[${i}]`;
    if (!f || typeof f !== "object") throw new LevelError(`${where} must be an object`);
    for (const k of Object.keys(f)) {
      if (!["tick", "afterCheckpoint", "delay", "drones", "cells", "randomLit", "cause"].includes(k)) throw new LevelError(`${where}: unknown field "${k}"`);
    }
    if ((f.tick === undefined) === (f.afterCheckpoint === undefined)) throw new LevelError(`${where} needs exactly one of tick or afterCheckpoint (with a delay)`);
    if (f.tick !== undefined && (!isInt(f.tick) || f.tick < 1)) throw new LevelError(`${where}.tick must be an integer tick >= 1`);
    if (f.afterCheckpoint !== undefined) {
      if (!isInt(f.afterCheckpoint) || f.afterCheckpoint < 1 || f.afterCheckpoint > checkpoints) {
        throw new LevelError(`${where}.afterCheckpoint must name a checkpoint of the goal, 1-${checkpoints}`);
      }
      if (!isInt(f.delay) || f.delay < 1) throw new LevelError(`${where}.delay must be an integer >= 1 (ticks after the checkpoint)`);
    } else if (f.delay !== undefined) throw new LevelError(`${where}.delay only goes with afterCheckpoint`);
    const who = [f.drones, f.cells, f.randomLit].filter((v) => v !== undefined).length;
    if (who !== 1) throw new LevelError(`${where} needs exactly one of drones, cells or randomLit`);
    if (f.drones !== undefined) {
      if (!Array.isArray(f.drones) || f.drones.length === 0) throw new LevelError(`${where}.drones must list drone ids`);
      for (const d of f.drones) {
        if (!isInt(d) || d < 0 || d >= config.droneCount) throw new LevelError(`${where}.drones: ${String(d)} is not a drone id (0-${config.droneCount - 1})`);
      }
    }
    if (f.cells !== undefined) {
      if (!Array.isArray(f.cells) || f.cells.length === 0) throw new LevelError(`${where}.cells must list cells`);
      for (const c of f.cells) {
        if (!c || !isInt(c.x) || !isInt(c.y) || !grid.inBounds(c.x, c.y)) throw new LevelError(`${where}.cells: (${c?.x}, ${c?.y}) is off the map`);
      }
    }
    if (f.randomLit !== undefined && (!isInt(f.randomLit) || f.randomLit < 1)) throw new LevelError(`${where}.randomLit must be a positive integer`);
    if (f.cause !== undefined && (typeof f.cause !== "string" || f.cause.trim() === "" || f.cause.length > MAX_FAILURE_CAUSE)) {
      throw new LevelError(`${where}.cause must be a short text (1-${MAX_FAILURE_CAUSE} characters)`);
    }
  }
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
      if (blocked[i]) throw new LevelError(`spawn (${c.x}, ${c.y}) is ${blocked[i] === CELL_PALLET ? "a pallet" : "an obstacle"}`);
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
