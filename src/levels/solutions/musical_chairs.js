// Musical chairs: reference solution. First come, first served.
//
// Every drone heads for the nearest pixel it hasn't seen filled, parks on it
// and lights up. Three rules keep it safe and moving:
// 1. Claim the nearest free pixel. A pixel is filled once a drone has parked
//    on it (it says so: broadcast("parked", 1)). Pick again every tick: if
//    someone parks on yours first, take the next nearest.
// 2. Route round parked drones. A breadth-first search from the target
//    through every cell not known to hold a parked drone gives each cell its
//    distance to the target; step to a neighbouring cell that is closer.
//    Flying straight at the pixel gets stuck behind a parked drone.
// 3. Give way to lower ids. Enter a cell only if it is empty and no drone
//    that might move, with a lower id than mine, is next to it: two drones
//    can never pick the same cell. A drone blocked for three ticks steps
//    aside at random, which breaks any standoff.

const W = 16;
const H = 12;
const PIXELS = plan();
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const filled = PIXELS.map(() => false);
let target = null; // index of the pixel I'm heading for
let parked = false;
let blocked = 0; // ticks in a row I couldn't move

const dist = (ax, ay, bx, by) => Math.abs(ax - bx) + Math.abs(ay - by);
const onMap = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

function step() {
  const me = pos();
  if (parked) {
    broadcast("parked", 1);
    return;
  }
  broadcast("parked", 0);
  const nbs = neighbors();
  const isParked = (n) => (n.data.parked ?? 0) === 1;

  // 1. Claim the nearest pixel not seen filled (keep mine on a tie)
  PIXELS.forEach((q, i) => {
    if (nbs.some((n) => isParked(n) && me.x + n.dx === q.x && me.y + n.dy === q.y)) filled[i] = true;
  });
  let best = Infinity;
  PIXELS.forEach((q, i) => {
    if (filled[i]) return;
    const d = dist(me.x, me.y, q.x, q.y) - (i === target ? 0.5 : 0);
    if (d < best) {
      best = d;
      target = i;
    }
  });
  const p = PIXELS[target];
  if (me.x === p.x && me.y === p.y) {
    parked = true;
    broadcast("parked", 1);
    light(p.r, p.g, p.b);
    return;
  }

  // 2. Route round parked drones: distances to the target, breadth first
  const wall = [];
  const steps = [];
  for (let i = 0; i < W * H; i++) {
    wall.push(false);
    steps.push(-1);
  }
  for (const n of nbs) if (isParked(n)) wall[me.x + n.dx + W * (me.y + n.dy)] = true;
  PIXELS.forEach((q, i) => {
    if (filled[i]) wall[q.x + W * q.y] = true;
  });
  const mine = me.x + W * me.y;
  const queue = [p.x + W * p.y];
  steps[queue[0]] = 0;
  for (let head = 0; head < queue.length && steps[mine] < 0; head++) {
    const c = queue[head];
    const cx = c % W;
    const cy = (c - cx) / W;
    for (const [dx, dy] of DIRS) {
      const x = cx + dx;
      const y = cy + dy;
      const k = x + W * y;
      if (x < 0 || y < 0 || x >= W || y >= H || wall[k] || steps[k] >= 0) continue;
      steps[k] = steps[c] + 1;
      queue.push(k);
    }
  }

  // 3. Give way: enter only an empty cell no lower id that might move is next to
  const canEnter = (x, y) =>
    onMap(x, y) &&
    !nbs.some((n) => me.x + n.dx === x && me.y + n.dy === y) &&
    !nbs.some((n) => !isParked(n) && n.id < id() && dist(me.x + n.dx, me.y + n.dy, x, y) === 1);

  const here = steps[mine];
  for (const [dx, dy] of DIRS) {
    const v = onMap(me.x + dx, me.y + dy) ? steps[me.x + dx + W * (me.y + dy)] : -1;
    if (v >= 0 && (here < 0 || v < here) && canEnter(me.x + dx, me.y + dy)) {
      blocked = 0;
      move(dx, dy);
      return;
    }
  }
  blocked += 1;
  if (blocked >= 3) {
    const free = DIRS.filter(([dx, dy]) => canEnter(me.x + dx, me.y + dy));
    if (free.length > 0) {
      const [dx, dy] = free[Math.floor(random() * free.length)];
      blocked = 0;
      move(dx, dy);
    }
  }
}
