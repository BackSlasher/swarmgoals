// Move resolution. Pure and symmetric: the result never depends on the order
// drones are listed in (only ids appear in the output, and every report list
// is sorted).
//
// Crashes (any of them ends the run):
//   edge      target is off the map
//   obstacle  target is an obstacle cell
//   contest   two or more movers target the same cell (all of them crash)
//   swap      A -> B's cell while B -> A's cell
//   blocked   target cell's occupant stays put. "Stays put" includes drones that
//             did not move, fried drones and drones that crashed, so this is
//             propagated to a fixed point (a stopped head crashes the queue behind it).
// Allowed: following into a cell vacated in the same tick; rotations of length >= 3.

import { CELL_PALLET } from "./level";
import type { Cell, CrashReason, CrashReport } from "./types";

export interface ResolveInput {
  width: number;
  height: number;
  /** Non-zero = obstacle (CELL_WALL or CELL_PALLET), indexed y * width + x. */
  blocked: Uint8Array;
  /** Per drone (any order): */
  ids: readonly number[];
  from: readonly Cell[];
  /** Requested target. Equal to `from` for drones staying put (including fried). */
  to: readonly Cell[];
}

export interface ResolveResult {
  /** moved[i]: drone i actually moves to to[i] this tick. */
  moved: boolean[];
  /** crashed[i]: drone i was involved in a crash as a mover (the occupant in "blocked" is not marked). */
  crashed: boolean[];
  /** Without tick (the caller stamps it); sorted by (first id, reason, cells). */
  crashes: Omit<CrashReport, "tick">[];
}

/** "error" and "memory" are reported by the World, never by the resolver. */
const REASON_ORDER: Record<CrashReason, number> = { edge: 0, obstacle: 1, contest: 2, swap: 3, blocked: 4, error: 5, memory: 6 };

export function resolveMoves(input: ResolveInput): ResolveResult {
  const { width, height, blocked, ids, from, to } = input;
  const n = ids.length;
  const idx = (c: Cell) => c.y * width + c.x;
  const inBounds = (c: Cell) => c.x >= 0 && c.y >= 0 && c.x < width && c.y < height;

  const moving = new Array<boolean>(n);
  const crashed = new Array<boolean>(n).fill(false);
  const fromIdx = new Array<number>(n);
  const toIdx = new Array<number>(n); // -1 when off-map
  const occupant = new Map<number, number>(); // cell -> drone (lookups only; never iterated)
  const crashes: Omit<CrashReport, "tick">[] = [];

  for (let i = 0; i < n; i++) {
    const f = from[i]!;
    const t = to[i]!;
    fromIdx[i] = idx(f);
    moving[i] = f.x !== t.x || f.y !== t.y;
    toIdx[i] = inBounds(t) ? idx(t) : -1;
    if (occupant.has(fromIdx[i]!)) throw new Error(`resolveMoves: two drones start in cell (${f.x}, ${f.y})`);
    occupant.set(fromIdx[i]!, i);
  }

  // 1. Edges and obstacles.
  for (let i = 0; i < n; i++) {
    if (!moving[i]) continue;
    const t = to[i]!;
    if (toIdx[i] === -1) {
      crashed[i] = true;
      crashes.push({ drones: [ids[i]!], cells: [{ x: t.x, y: t.y }], reason: "edge" });
    } else if (blocked[toIdx[i]!]) {
      crashed[i] = true;
      crashes.push({ drones: [ids[i]!], cells: [{ x: t.x, y: t.y }], reason: "obstacle", ...(blocked[toIdx[i]!] === CELL_PALLET ? { hit: "pallet" as const } : {}) });
    }
  }

  // 2. Contests: group in-map movers by target cell.
  const targeters = new Map<number, number[]>(); // cell -> movers targeting it (lookups only)
  for (let i = 0; i < n; i++) {
    if (!moving[i] || toIdx[i] === -1 || blocked[toIdx[i]!]) continue;
    const list = targeters.get(toIdx[i]!);
    if (list) list.push(i);
    else targeters.set(toIdx[i]!, [i]);
  }
  for (let i = 0; i < n; i++) {
    if (!moving[i] || toIdx[i] === -1 || blocked[toIdx[i]!]) continue;
    const list = targeters.get(toIdx[i]!)!;
    if (list.length < 2) continue;
    crashed[i] = true;
    // Report the group once, from its smallest drone index.
    if (list[0] === i) {
      const t = to[i]!;
      crashes.push({ drones: list.map((k) => ids[k]!), cells: [{ x: t.x, y: t.y }], reason: "contest" });
    }
  }

  // 3. Swaps (checked on the declared intents, independently of contests).
  for (let i = 0; i < n; i++) {
    if (!moving[i] || toIdx[i] === -1) continue;
    const j = occupant.get(toIdx[i]!);
    if (j === undefined || j === i || !moving[j] || toIdx[j] !== fromIdx[i]) continue;
    crashed[i] = true;
    crashed[j] = true;
    if (ids[i]! < ids[j]!) {
      crashes.push({ drones: [ids[i]!, ids[j]!], cells: [{ ...from[i]! }, { ...from[j]! }], reason: "swap" });
    }
  }

  // 4. Blocked, propagated to a fixed point with a worklist. A drone "stays" if it
  //    did not move or has crashed. Each stayer blocks the (non-crashed) movers
  //    targeting its cell; those then stay too. The final crashed set is the least
  //    fixed point, so it does not depend on processing order.
  const queue: number[] = [];
  for (let i = 0; i < n; i++) if (!moving[i] || crashed[i]) queue.push(i);
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q]!;
    const list = targeters.get(fromIdx[k]!);
    if (!list) continue;
    for (const m of list) {
      if (crashed[m]) continue;
      crashed[m] = true;
      const t = to[m]!;
      crashes.push({ drones: [ids[m]!, ids[k]!], cells: [{ x: t.x, y: t.y }], reason: "blocked" });
      queue.push(m);
    }
  }

  for (const c of crashes) {
    if (c.reason === "contest") c.drones.sort((a, b) => a - b);
  }
  crashes.sort((a, b) => {
    const minA = Math.min(...a.drones);
    const minB = Math.min(...b.drones);
    if (minA !== minB) return minA - minB;
    if (a.reason !== b.reason) return REASON_ORDER[a.reason] - REASON_ORDER[b.reason];
    const ca = a.cells[0]!;
    const cb = b.cells[0]!;
    return ca.y - cb.y || ca.x - cb.x || a.drones[0]! - b.drones[0]!;
  });

  const moved = new Array<boolean>(n);
  for (let i = 0; i < n; i++) moved[i] = moving[i]! && !crashed[i];
  return { moved, crashed, crashes };
}
