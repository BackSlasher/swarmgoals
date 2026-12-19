// Snapshot timeline for the 3D view: the current snapshot, where each drone was
// drawn when it arrived (so glides chain smoothly), and the crash / solved
// effect clocks. Same semantics as the 2D renderer. Pure: no DOM, no WebGL.

import type { DroneSnapshot, GoalConfig, SpawnConfig, WorldSnapshot } from "../../engine/types";

export interface Pos {
  x: number;
  y: number;
}

/** smoothstep easing of the glide fraction. */
export function ease(a: number): number {
  const t = Math.min(1, Math.max(0, a));
  return t * t * (3 - 2 * t);
}

/** How long a drone the level took out takes to vanish (ms); the 2D view uses the same. */
export const LOST_FX_MS = 700;

export class SnapshotTimeline {
  cur: WorldSnapshot | null = null;
  private prevPos = new Map<number, Pos>();
  private arrivedAt = 0;
  private glideMs = 100;
  /** Crash effect: start time and the drones involved. */
  crashFx: { key: string; start: number; drones: Set<number> } | null = null;
  /** Goal reached: start time of the celebration. */
  solvedFx: { key: string; start: number } | null = null;
  /** Drones the level took out since the last snapshot of this run (LevelConfig.failures):
   *  each shrinks and sparks where it was drawn for LOST_FX_MS. */
  lostFx: { id: number; start: number; at: Pos; led: [number, number, number] }[] = [];
  /** Bumped on every push, so the renderer knows to rebuild static layers. */
  version = 0;

  push(snap: WorldSnapshot, now: number, glideMs: number): void {
    const cur = this.cur;
    const sameWorld = !!cur && cur.width === snap.width && cur.drones.length === snap.drones.length && snap.tick > cur.tick;
    const from = new Map<number, Pos>();
    if (sameWorld) for (const d of cur.drones) from.set(d.id, this.pos(d, now));
    // Only a loss seen happening fades out; a drone already lost (a reload, a rewind) is simply gone.
    this.lostFx = sameWorld ? this.lostFx.filter((f) => now - f.start < LOST_FX_MS) : [];
    if (sameWorld) {
      for (const d of snap.drones) if (d.lost && !cur.drones[d.id]?.lost) this.lostFx.push({ id: d.id, start: now, at: from.get(d.id) ?? { x: d.x, y: d.y }, led: cur.drones[d.id]!.led });
    }
    this.prevPos = from;
    this.cur = snap;
    const o = snap.outcome;
    if (o?.kind === "crash") {
      const key = `${o.tick}:${snap.width}x${snap.height}`;
      if (this.crashFx?.key !== key) this.crashFx = { key, start: now, drones: new Set(o.crashes.flatMap((c) => c.drones)) };
    } else this.crashFx = null;
    if (o?.kind === "goal") {
      const key = `${o.tick}:${snap.width}x${snap.height}`;
      if (this.solvedFx?.key !== key) this.solvedFx = { key, start: now };
    } else this.solvedFx = null;
    this.arrivedAt = now;
    this.glideMs = Math.max(1, glideMs);
    this.version++;
  }

  /** Where drone `d` of the current snapshot is drawn at `now`. */
  pos(d: DroneSnapshot, now: number): Pos {
    const p = this.prevPos.get(d.id);
    if (!p) return { x: d.x, y: d.y };
    const e = ease((now - this.arrivedAt) / this.glideMs);
    return { x: p.x + (d.x - p.x) * e, y: p.y + (d.y - p.y) * e };
  }

  /** True while a lost drone is still fading out. */
  fading(now: number): boolean {
    return this.lostFx.some((f) => now - f.start < LOST_FX_MS);
  }

  /** True while drones are still gliding towards the current snapshot. */
  gliding(now: number): boolean {
    return this.prevPos.size > 0 && now - this.arrivedAt < this.glideMs;
  }
}

/**
 * The launch pad for a level's spawn: with fixed spawn cells all in one row,
 * that row from the leftmost to the rightmost cell; otherwise (random zones,
 * scattered cells) no pad. Snapshots don't carry the pad, so it comes from the config.
 */
export function padFromSpawn(spawn: SpawnConfig | undefined): Pos[] {
  return spawn?.mode === "fixed" ? padCells(spawn.cells) : [];
}

/**
 * The pad to draw for a level: its launch pad, or, when the drones start
 * scattered (no pad) and land on one row, that row: the pier. An inZone goal
 * one cell high (Right of way) is the pier itself. A picture goal all on one
 * row (Merge: each drone's own berth) makes the whole row of the field, `width`
 * cells, the pier, less the berths, which are drawn as goal tiles.
 */
export function padFor(spawn: SpawnConfig | undefined, goal: GoalConfig | undefined, width = 0): Pos[] {
  const pad = padFromSpawn(spawn);
  const p = goal?.predicate;
  if (pad.length > 0 || !p) return pad;
  if (p.type === "inZone" && p.zone.h === 1) return Array.from({ length: p.zone.w }, (_, i) => ({ x: p.zone.x + i, y: p.zone.y }));
  if (p.type === "picture" && width > 0 && p.cells.length > 0) {
    const y = p.cells[0]!.y;
    if (p.cells.some((c) => c.y !== y)) return pad;
    const berths = new Set(p.cells.map((c) => c.x));
    return Array.from({ length: width }, (_, x) => ({ x, y })).filter((c) => !berths.has(c.x));
  }
  return pad;
}

/** One row of cells from the leftmost to the rightmost of `drones`, if they all share a row and are not scattered; else none. */
export function padCells(drones: readonly { x: number; y: number }[]): Pos[] {
  if (drones.length === 0) return [];
  const y = drones[0]!.y;
  if (drones.some((d) => d.y !== y)) return [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const d of drones) {
    lo = Math.min(lo, d.x);
    hi = Math.max(hi, d.x);
  }
  if (hi - lo + 1 > drones.length * 2) return []; // scattered along the row: not a pad
  const out: Pos[] = [];
  for (let x = lo; x <= hi; x++) out.push({ x, y });
  return out;
}

/** Cells of a picture target held by a live drone (the assigned one, if any) showing its colour
 *  (per-channel tolerance, default 40); a colourless cell takes any LED. */
export function heldTargets(s: WorldSnapshot, tolerance = 40): Set<number> {
  const held = new Set<number>();
  const t = s.goal.targets;
  if (!t) return held;
  const at = new Map<number, DroneSnapshot>();
  for (const d of s.drones) if (d.alive) at.set(d.y * s.width + d.x, d);
  t.forEach((c, i) => {
    const d = at.get(c.y * s.width + c.x);
    if (d && (c.drone === undefined || d.id === c.drone) && (!c.color || d.led.every((v, k) => Math.abs(v - c.color![k]!) <= tolerance))) held.add(i);
  });
  return held;
}

/** Ids of the selected drone's comm neighbours. */
export function neighboursOf(links: readonly number[], sel: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < links.length; i += 2) {
    if (links[i] === sel) out.push(links[i + 1]!);
    else if (links[i + 1] === sel) out.push(links[i]!);
  }
  return out;
}
