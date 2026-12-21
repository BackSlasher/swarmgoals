// route(x, y, avoid): the autopilot's path planner (docs/levels-plan.md, 1-12
// Musical chairs). A breadth-first search on the grid from the target outwards,
// 4-way unit moves, that stops as soon as it reaches the robot's own cell. The
// answer is every first step that lies on a shortest way there.
//
// Pure: the World decides what is solid (the map's walls, which are the floor
// plan, plus the cells the player asked to avoid; pallets and shelves only if
// listed) and passes it in.

/** The four unit moves, in the fixed order used on ties: right, left, forward, back. */
const DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export interface RouteResult {
  /** First steps [dx, dy] onto a shortest way to the target, best first. [] if already there or there is no way. */
  steps: [number, number][];
  /** Cells the search took off its queue (the cost: route() charges 1 instruction per cell). */
  explored: number;
}

/** Scratch buffers, reused between calls (a call never re-enters). */
let dist = new Int32Array(0);
let queue = new Int32Array(0);

/**
 * Shortest-way first steps from (fx, fy) to (tx, ty) on a width x height grid.
 * `solid[y * width + x]` non-zero: the robot may not enter (x, y). The start
 * and the target are never solid (the caller clears them, or not: they are
 * skipped here). Both cells must be on the map.
 *
 * Every returned step is to a neighbouring cell exactly one move closer, so
 * all of them are equally short. They are ordered by the straight-line
 * distance from that cell to the target (nearest first: the step that closes
 * the bigger gap comes first), then right, left, forward (+y), back (-y).
 */
export function routeSteps(width: number, height: number, fx: number, fy: number, tx: number, ty: number, solid: ArrayLike<number>): RouteResult {
  if (fx === tx && fy === ty) return { steps: [], explored: 0 };
  const n = width * height;
  if (dist.length < n) {
    dist = new Int32Array(n);
    queue = new Int32Array(n);
  }
  dist.fill(-1, 0, n);
  const start = fy * width + fx;
  const target = ty * width + tx;
  dist[target] = 0;
  queue[0] = target;
  let head = 0;
  let tail = 1;
  let explored = 0;
  while (head < tail && dist[start]! < 0) {
    const c = queue[head++]!;
    explored++;
    const cx = c % width;
    const cy = (c - cx) / width;
    const d = dist[c]! + 1;
    for (const [dx, dy] of DIRS) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const k = y * width + x;
      if (dist[k]! >= 0 || (solid[k] && k !== start)) continue;
      dist[k] = d;
      queue[tail++] = k;
    }
  }
  const here = dist[start]!;
  if (here < 0) return { steps: [], explored };
  const steps: [number, number][] = [];
  for (const [dx, dy] of DIRS) {
    const x = fx + dx;
    const y = fy + dy;
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    if (dist[y * width + x] === here - 1) steps.push([dx, dy]);
  }
  const crow = ([dx, dy]: [number, number]) => (fx + dx - tx) ** 2 + (fy + dy - ty) ** 2;
  steps.sort((a, b) => crow(a) - crow(b)); // stable: ties keep the DIRS order
  return { steps, explored };
}
