import { describe, expect, it } from "vitest";
import { resolveMoves, type ResolveResult } from "./resolve";
import { Xoshiro128ss } from "./prng";
import type { Cell } from "./types";

// A drone spec: [id, x, y, dx, dy]. dx = dy = 0 means "stays put".
type Spec = [id: number, x: number, y: number, dx: number, dy: number];

function resolve(specs: Spec[], opts: { w?: number; h?: number; walls?: Cell[] } = {}): ResolveResult & { byId: Map<number, { moved: boolean; crashed: boolean }> } {
  const width = opts.w ?? 10;
  const height = opts.h ?? 10;
  const blocked = new Uint8Array(width * height);
  for (const c of opts.walls ?? []) blocked[c.y * width + c.x] = 1;
  const res = resolveMoves({
    width,
    height,
    blocked,
    ids: specs.map((s) => s[0]),
    from: specs.map((s) => ({ x: s[1], y: s[2] })),
    to: specs.map((s) => ({ x: s[1] + s[3], y: s[2] + s[4] })),
  });
  const byId = new Map(specs.map((s, i) => [s[0], { moved: res.moved[i]!, crashed: res.crashed[i]! }]));
  return { ...res, byId };
}

const movedIds = (r: ReturnType<typeof resolve>) => [...r.byId].filter(([, v]) => v.moved).map(([k]) => k).sort((a, b) => a - b);
const crashedIds = (r: ReturnType<typeof resolve>) => [...r.byId].filter(([, v]) => v.crashed).map(([k]) => k).sort((a, b) => a - b);

describe("resolveMoves: basics", () => {
  it("moves into an empty cell", () => {
    const r = resolve([[1, 2, 2, 1, 0]]);
    expect(movedIds(r)).toEqual([1]);
    expect(r.crashes).toEqual([]);
  });

  it("staying put is never a crash", () => {
    const r = resolve([[1, 2, 2, 0, 0], [2, 3, 2, 0, 0]]);
    expect(movedIds(r)).toEqual([]);
    expect(r.crashes).toEqual([]);
  });

  it("no drones", () => {
    expect(resolve([]).crashes).toEqual([]);
  });

  it.each([
    ["left", 0, 3, -1, 0, -1, 3],
    ["right", 9, 3, 1, 0, 10, 3],
    ["top", 3, 0, 0, -1, 3, -1],
    ["bottom", 3, 9, 0, 1, 3, 10],
  ])("moving off the %s edge crashes", (_n, x, y, dx, dy, tx, ty) => {
    const r = resolve([[7, x, y, dx, dy]]);
    expect(r.crashes).toEqual([{ drones: [7], cells: [{ x: tx, y: ty }], reason: "edge" }]);
    expect(movedIds(r)).toEqual([]);
  });

  it("moving into an obstacle crashes", () => {
    const r = resolve([[1, 2, 2, 0, 1]], { walls: [{ x: 2, y: 3 }] });
    expect(r.crashes).toEqual([{ drones: [1], cells: [{ x: 2, y: 3 }], reason: "obstacle" }]);
  });

  it("throws if two drones start in the same cell", () => {
    expect(() => resolve([[1, 2, 2, 0, 0], [2, 2, 2, 1, 0]])).toThrow();
  });
});

describe("resolveMoves: contests", () => {
  it("two drones targeting the same cell head-on both crash", () => {
    const r = resolve([[1, 1, 5, 1, 0], [2, 3, 5, -1, 0]]);
    expect(crashedIds(r)).toEqual([1, 2]);
    expect(r.crashes).toEqual([{ drones: [1, 2], cells: [{ x: 2, y: 5 }], reason: "contest" }]);
  });

  it("two drones targeting the same cell at a right angle both crash", () => {
    const r = resolve([[5, 1, 5, 1, 0], [3, 2, 4, 0, 1]]);
    expect(r.crashes).toEqual([{ drones: [3, 5], cells: [{ x: 2, y: 5 }], reason: "contest" }]);
  });

  it("three-way contest is one group", () => {
    const r = resolve([[1, 1, 5, 1, 0], [2, 3, 5, -1, 0], [3, 2, 4, 0, 1]]);
    expect(crashedIds(r)).toEqual([1, 2, 3]);
    expect(r.crashes).toEqual([{ drones: [1, 2, 3], cells: [{ x: 2, y: 5 }], reason: "contest" }]);
  });

  it("four-way contest from all sides", () => {
    const r = resolve([[4, 1, 5, 1, 0], [2, 3, 5, -1, 0], [3, 2, 4, 0, 1], [1, 2, 6, 0, -1]]);
    expect(r.crashes).toEqual([{ drones: [1, 2, 3, 4], cells: [{ x: 2, y: 5 }], reason: "contest" }]);
  });

  it("contest for a cell whose occupant leaves is still a contest; the leaver moves", () => {
    // 2 leaves (2,5) to the right; 1 and 3 both want (2,5).
    const r = resolve([[1, 1, 5, 1, 0], [2, 2, 5, 1, 0], [3, 2, 4, 0, 1]]);
    expect(movedIds(r)).toEqual([2]);
    expect(r.crashes).toEqual([{ drones: [1, 3], cells: [{ x: 2, y: 5 }], reason: "contest" }]);
  });

  it("contest for an occupied cell whose occupant stays reports only the contest", () => {
    const r = resolve([[1, 1, 5, 1, 0], [2, 2, 5, 0, 0], [3, 3, 5, -1, 0]]);
    expect(crashedIds(r)).toEqual([1, 3]);
    expect(r.crashes).toEqual([{ drones: [1, 3], cells: [{ x: 2, y: 5 }], reason: "contest" }]);
  });

  it("separate contests are reported separately", () => {
    const r = resolve([[1, 0, 0, 1, 0], [2, 2, 0, -1, 0], [3, 5, 5, 1, 0], [4, 7, 5, -1, 0]]);
    expect(r.crashes.map((c) => c.drones)).toEqual([[1, 2], [3, 4]]);
  });
});

describe("resolveMoves: swaps", () => {
  it("horizontal swap crashes both", () => {
    const r = resolve([[1, 2, 2, 1, 0], [2, 3, 2, -1, 0]]);
    expect(crashedIds(r)).toEqual([1, 2]);
    expect(r.crashes).toEqual([{ drones: [1, 2], cells: [{ x: 2, y: 2 }, { x: 3, y: 2 }], reason: "swap" }]);
  });

  it("vertical swap crashes both, reported with lower id first", () => {
    const r = resolve([[9, 2, 3, 0, -1], [4, 2, 2, 0, 1]]);
    expect(r.crashes).toEqual([{ drones: [4, 9], cells: [{ x: 2, y: 2 }, { x: 2, y: 3 }], reason: "swap" }]);
  });

  it("a queue behind a swap: the first follower contests, the rest are blocked", () => {
    // 1 <-> 2 swap; 3 wants 2's cell (3,2), which 1 also wants -> contest; 4 follows 3.
    const r = resolve([[1, 2, 2, 1, 0], [2, 3, 2, -1, 0], [3, 4, 2, -1, 0], [4, 5, 2, -1, 0]]);
    expect(crashedIds(r)).toEqual([1, 2, 3, 4]);
    expect(r.crashes).toEqual([
      { drones: [1, 3], cells: [{ x: 3, y: 2 }], reason: "contest" },
      { drones: [1, 2], cells: [{ x: 2, y: 2 }, { x: 3, y: 2 }], reason: "swap" },
      { drones: [4, 3], cells: [{ x: 4, y: 2 }], reason: "blocked" },
    ]);
  });

  it("swap plus contest on one of the cells reports both", () => {
    // 1 <-> 2 swap; 3 also wants 1's cell (2,2), where 2 is heading.
    const r = resolve([[1, 2, 2, 1, 0], [2, 3, 2, -1, 0], [3, 2, 1, 0, 1]]);
    expect(crashedIds(r)).toEqual([1, 2, 3]);
    expect(r.crashes.map((c) => c.reason).sort()).toEqual(["contest", "swap"]);
  });
});

describe("resolveMoves: blocked and propagation", () => {
  it("moving into a stationary drone crashes the mover only", () => {
    const r = resolve([[1, 2, 2, 1, 0], [2, 3, 2, 0, 0]]);
    expect(crashedIds(r)).toEqual([1]);
    expect(r.crashes).toEqual([{ drones: [1, 2], cells: [{ x: 3, y: 2 }], reason: "blocked" }]);
  });

  it("following into a vacated cell is allowed", () => {
    const r = resolve([[1, 2, 2, 1, 0], [2, 3, 2, 1, 0]]);
    expect(movedIds(r)).toEqual([1, 2]);
    expect(r.crashes).toEqual([]);
  });

  it("following around a corner is allowed", () => {
    const r = resolve([[1, 2, 2, 1, 0], [2, 3, 2, 0, 1]]);
    expect(movedIds(r)).toEqual([1, 2]);
  });

  it("a train of 6 moves together", () => {
    const specs: Spec[] = [];
    for (let k = 0; k < 6; k++) specs.push([k + 1, k, 4, 1, 0]);
    const r = resolve(specs);
    expect(movedIds(r)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("a train whose head is stopped crashes every follower (propagation)", () => {
    // head 6 stays at (5,4); 1..5 push towards it.
    const specs: Spec[] = [];
    for (let k = 0; k < 5; k++) specs.push([k + 1, k, 4, 1, 0]);
    specs.push([6, 5, 4, 0, 0]);
    const r = resolve(specs);
    expect(movedIds(r)).toEqual([]);
    expect(crashedIds(r)).toEqual([1, 2, 3, 4, 5]);
    expect(r.crashes).toEqual([
      { drones: [1, 2], cells: [{ x: 1, y: 4 }], reason: "blocked" },
      { drones: [2, 3], cells: [{ x: 2, y: 4 }], reason: "blocked" },
      { drones: [3, 4], cells: [{ x: 3, y: 4 }], reason: "blocked" },
      { drones: [4, 5], cells: [{ x: 4, y: 4 }], reason: "blocked" },
      { drones: [5, 6], cells: [{ x: 5, y: 4 }], reason: "blocked" },
    ]);
  });

  it("propagation does not depend on listing order (reverse-listed train)", () => {
    const specs: Spec[] = [];
    for (let k = 4; k >= 0; k--) specs.push([k + 1, k, 4, 1, 0]);
    specs.push([6, 5, 4, 0, 0]);
    expect(crashedIds(resolve(specs))).toEqual([1, 2, 3, 4, 5]);
  });

  it("a train whose head hits a wall crashes the whole train", () => {
    const r = resolve([[1, 0, 0, 1, 0], [2, 1, 0, 1, 0], [3, 2, 0, 1, 0]], { walls: [{ x: 3, y: 0 }] });
    expect(crashedIds(r)).toEqual([1, 2, 3]);
    expect(r.crashes[0]).toEqual({ drones: [1, 2], cells: [{ x: 1, y: 0 }], reason: "blocked" });
    expect(r.crashes).toContainEqual({ drones: [3], cells: [{ x: 3, y: 0 }], reason: "obstacle" });
  });

  it("a train whose head leaves the map crashes the whole train", () => {
    const r = resolve([[1, 8, 0, 1, 0], [2, 9, 0, 1, 0]]);
    expect(crashedIds(r)).toEqual([1, 2]);
    expect(r.crashes.map((c) => c.reason).sort()).toEqual(["blocked", "edge"]);
  });

  it("a train whose head is in a contest crashes the whole train", () => {
    // 1 -> 2 -> (contest at (3,0) with 9 coming from below)
    const r = resolve([[1, 1, 0, 1, 0], [2, 2, 0, 1, 0], [9, 3, 1, 0, -1]]);
    expect(crashedIds(r)).toEqual([1, 2, 9]);
    expect(r.crashes).toEqual([
      { drones: [1, 2], cells: [{ x: 2, y: 0 }], reason: "blocked" },
      { drones: [2, 9], cells: [{ x: 3, y: 0 }], reason: "contest" },
    ]);
  });

  it("two trains merging into one cell: contest, both tails blocked, unrelated drones fine", () => {
    const r = resolve([
      [1, 0, 3, 1, 0],
      [2, 1, 3, 1, 0], // -> (2,3)
      [3, 2, 1, 0, 1],
      [4, 2, 2, 0, 1], // -> (2,3)
      [5, 7, 7, 1, 0], // unrelated
    ]);
    expect(crashedIds(r)).toEqual([1, 2, 3, 4]);
    expect(movedIds(r)).toEqual([5]);
  });

  it("a branch: two followers of one leader contest the leader's cell; leader moves", () => {
    const r = resolve([[1, 5, 5, 1, 0], [2, 4, 5, 1, 0], [3, 5, 4, 0, 1]]);
    expect(movedIds(r)).toEqual([1]);
    expect(r.crashes).toEqual([{ drones: [2, 3], cells: [{ x: 5, y: 5 }], reason: "contest" }]);
  });

  it("fried / stopped drones are walls for followers", () => {
    const r = resolve([[1, 4, 4, 0, 1], [2, 4, 5, 0, 0]]);
    expect(r.crashes).toEqual([{ drones: [1, 2], cells: [{ x: 4, y: 5 }], reason: "blocked" }]);
  });

  it("a drone moving into a vacated cell whose leaver is blocked downstream crashes", () => {
    // 1 -> (2,0) [2's cell]; 2 -> (3,0) [3's cell]; 3 stays.
    const r = resolve([[1, 1, 0, 1, 0], [2, 2, 0, 1, 0], [3, 3, 0, 0, 0]]);
    expect(crashedIds(r)).toEqual([1, 2]);
  });
});

describe("resolveMoves: rotations", () => {
  it("a 4-cycle in a 2x2 block rotates", () => {
    // (0,0)->(1,0)->(1,1)->(0,1)->(0,0)
    const r = resolve([[1, 0, 0, 1, 0], [2, 1, 0, 0, 1], [3, 1, 1, -1, 0], [4, 0, 1, 0, -1]]);
    expect(movedIds(r)).toEqual([1, 2, 3, 4]);
    expect(r.crashes).toEqual([]);
  });

  it("an 8-cycle around a 3x3 ring rotates", () => {
    const ring: [number, number][] = [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [1, 2], [0, 2], [0, 1]];
    const specs: Spec[] = ring.map(([x, y], k) => {
      const [nx, ny] = ring[(k + 1) % ring.length]!;
      return [k + 1, x, y, nx - x, ny - y];
    });
    const r = resolve(specs);
    expect(movedIds(r)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("a rotation with a follower attached is a contest (two drones want one cell)", () => {
    const r = resolve([[1, 0, 0, 1, 0], [2, 1, 0, 0, 1], [3, 1, 1, -1, 0], [4, 0, 1, 0, -1], [5, 2, 0, -1, 0]]);
    expect(r.crashes).toContainEqual({ drones: [1, 5], cells: [{ x: 1, y: 0 }], reason: "contest" });
    // The contest freezes 1, which blocks the drone behind it, and so on around the cycle.
    expect(crashedIds(r)).toEqual([1, 2, 3, 4, 5]);
  });

  it("a rotation with one stopped member crashes all the movers", () => {
    // 3 positions of a 4-cycle move, the 4th stays: it's a train into a stopped head.
    const r = resolve([[1, 0, 0, 1, 0], [2, 1, 0, 0, 1], [3, 1, 1, -1, 0], [4, 0, 1, 0, 0]]);
    expect(crashedIds(r)).toEqual([1, 2, 3]);
  });

  it("a train feeding out of a rotation is impossible but a train behind a rotation's exit is fine", () => {
    // Rotation of 4 at (0..1, 0..1) and an unrelated train at y=5.
    const r = resolve([
      [1, 0, 0, 1, 0], [2, 1, 0, 0, 1], [3, 1, 1, -1, 0], [4, 0, 1, 0, -1],
      [5, 0, 5, 1, 0], [6, 1, 5, 1, 0], [7, 2, 5, 1, 0],
    ]);
    expect(movedIds(r)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

// ---------------------------------------------------------------- properties

/** Naive reference: iterate the rules literally until nothing changes. */
function referenceCrashed(specs: Spec[], w: number, h: number, blocked: Uint8Array): Set<number> {
  const key = (x: number, y: number) => `${x},${y}`;
  const crashed = new Set<number>();
  const moving = (s: Spec) => s[3] !== 0 || s[4] !== 0;
  const target = (s: Spec) => [s[1] + s[3], s[2] + s[4]] as const;
  const at = new Map(specs.map((s) => [key(s[1], s[2]), s]));
  for (const s of specs) {
    if (!moving(s)) continue;
    const [tx, ty] = target(s);
    if (tx < 0 || ty < 0 || tx >= w || ty >= h || blocked[ty * w + tx]) crashed.add(s[0]);
    if (specs.some((o) => o !== s && moving(o) && target(o)[0] === tx && target(o)[1] === ty)) crashed.add(s[0]);
    const occ = at.get(key(tx, ty));
    if (occ && moving(occ) && target(occ)[0] === s[1] && target(occ)[1] === s[2]) crashed.add(s[0]);
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const s of specs) {
      if (!moving(s) || crashed.has(s[0])) continue;
      const occ = at.get(key(...target(s)));
      if (occ && (!moving(occ) || crashed.has(occ[0]))) {
        crashed.add(s[0]);
        changed = true;
      }
    }
  }
  return crashed;
}

describe("resolveMoves: properties", () => {
  it("matches a naive reference and is independent of listing order (randomised)", () => {
    const rng = Xoshiro128ss.fromSeed(1234);
    const dirs: [number, number][] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let trial = 0; trial < 3000; trial++) {
      const w = rng.range(2, 6);
      const h = rng.range(2, 6);
      const blocked = new Uint8Array(w * h);
      const cells: number[] = [];
      for (let i = 0; i < w * h; i++) {
        if (rng.nextInt(8) === 0) blocked[i] = 1;
        else cells.push(i);
      }
      // shuffle and take a random number of drones
      for (let i = cells.length - 1; i > 0; i--) {
        const j = rng.nextInt(i + 1);
        [cells[i], cells[j]] = [cells[j]!, cells[i]!];
      }
      const n = rng.range(0, cells.length);
      const specs: Spec[] = cells.slice(0, n).map((c, k) => {
        const [dx, dy] = dirs[rng.nextInt(5)]!;
        return [k * 3 + 1, c % w, Math.floor(c / w), dx, dy];
      });
      const run = (list: Spec[]) =>
        resolveMoves({
          width: w,
          height: h,
          blocked,
          ids: list.map((s) => s[0]),
          from: list.map((s) => ({ x: s[1], y: s[2] })),
          to: list.map((s) => ({ x: s[1] + s[3], y: s[2] + s[4] })),
        });
      const a = run(specs);
      const crashedA = new Set(specs.filter((_, i) => a.crashed[i]).map((s) => s[0]));
      expect(crashedA).toEqual(referenceCrashed(specs, w, h, blocked));
      // Reversed and rotated listings give the same crashes (as ids) and reports.
      for (const perm of [[...specs].reverse(), [...specs.slice(n >> 1), ...specs.slice(0, n >> 1)]]) {
        const b = run(perm);
        const crashedB = new Set(perm.filter((_, i) => b.crashed[i]).map((s) => s[0]));
        expect(crashedB).toEqual(crashedA);
        expect(b.crashes).toEqual(a.crashes);
      }
      // Survivors end in distinct, free, in-bounds cells.
      const finals = new Set<number>();
      specs.forEach((s, i) => {
        const [x, y] = a.moved[i] ? [s[1] + s[3], s[2] + s[4]] : [s[1], s[2]];
        expect(x >= 0 && y >= 0 && x < w && y < h).toBe(true);
        expect(blocked[y * w + x]).toBe(0);
        finals.add(y * w + x);
      });
      expect(finals.size).toBe(specs.length);
    }
  });
});

describe("resolveMoves: the under rule (shelves)", () => {
  // A resting shelf at (3, 2); `laden` lists the ids carrying a shelf.
  const run = (specs: Spec[], laden: number[]) => {
    const width = 10;
    const shelfAt = new Uint8Array(width * 10);
    shelfAt[2 * width + 3] = 1;
    return resolveMoves({
      width,
      height: 10,
      blocked: new Uint8Array(width * 10),
      ids: specs.map((s) => s[0]),
      from: specs.map((s) => ({ x: s[1], y: s[2] })),
      to: specs.map((s) => ({ x: s[1] + s[3], y: s[2] + s[4] })),
      laden: specs.map((s) => laden.includes(s[0])),
      shelfAt,
    });
  };

  it("an empty drone drives under a resting shelf; a laden one crashes into it (obstacle, hit shelf)", () => {
    expect(run([[1, 2, 2, 1, 0]], []).crashes).toEqual([]);
    expect(run([[1, 2, 2, 1, 0]], [1]).crashes).toEqual([{ drones: [1], cells: [{ x: 3, y: 2 }], reason: "obstacle", hit: "shelf" }]);
  });

  it("the crashed laden drone stays, so a drone following it is blocked; one that wasn't heading there is fine", () => {
    const r = run([[1, 2, 2, 1, 0], [2, 1, 2, 1, 0], [3, 5, 5, 0, 1]], [1, 2]);
    expect(r.crashes.map((c) => [c.drones, c.reason])).toEqual([[[1], "obstacle"], [[2, 1], "blocked"]]);
    expect(r.moved).toEqual([false, false, true]);
  });

  it("a laden drone may follow a laden drone into the cell it leaves (the shelf there is carried, not resting)", () => {
    const r = run([[1, 5, 4, 1, 0], [2, 4, 4, 1, 0]], [1, 2]);
    expect(r.crashes).toEqual([]);
    expect(r.moved).toEqual([true, true]);
  });
});
