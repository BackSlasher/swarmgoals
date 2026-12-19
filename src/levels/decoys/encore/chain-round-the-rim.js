// decoy: never counts: the drones fill the hour marks clockwise from 1 o'clock and the last one in the chain lights the tip, which lands on the right hour; but the hand's centre and shaft need the count, and nobody near them knows it

const W = 16;
const H = 13;
// the hour marks, 1 o'clock to 12: the red tip of each hour's face
const PIXELS = [];
for (let h = 1; h <= 12; h++) PIXELS.push(plan().faces[h].find((q) => q.r === 255 && q.g === 90));
let t = 0;
let hour = null; // the hour mark I parked on
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const filled = PIXELS.map(() => false);
let target = null; // index of the pixel I'm heading for
let parked = false;
let blocked = 0; // ticks in a row I couldn't move

const dist = (ax, ay, bx, by) => Math.abs(ax - bx) + Math.abs(ay - by);
const onMap = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

function step() {
  t += 1;
  const me = pos();
  if (parked) {
    broadcast("parked", 1);
    // the chain has settled: only its last drone, with an empty mark after it, stays lit as the tip
    if (t > 80) {
      const next = PIXELS[hour % 12];
      const taken = neighbors().some((n) => me.x + n.dx === next.x && me.y + n.dy === next.y);
      if (taken || hour === 12) light(0, 0, 0);
    }
    return;
  }
  broadcast("parked", 0);
  const nbs = neighbors();
  const isParked = (n) => (n.data.parked ?? 0) === 1;

  // 1. Claim the first hour mark, clockwise from 1, not seen filled
  PIXELS.forEach((q, i) => {
    if (nbs.some((n) => isParked(n) && me.x + n.dx === q.x && me.y + n.dy === q.y)) filled[i] = true;
  });
  let best = Infinity;
  PIXELS.forEach((q, i) => {
    if (filled[i]) return;
    const d = i * 100 + dist(me.x, me.y, q.x, q.y); // the lowest hour first
    if (d < best) {
      best = d;
      target = i;
    }
  });
  const p = PIXELS[target];
  if (me.x === p.x && me.y === p.y) {
    parked = true;
    hour = target + 1;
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
