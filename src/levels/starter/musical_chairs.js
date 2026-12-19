// Musical chairs
// Run it: every drone flies straight at the nearest free pixel, and some
// get stuck behind a drone already parked on the way.
// The approach: claim the nearest free pixel, route round the filled ones,
// give way to lower ids. Claiming (1) and giving way (3) are done below.
// TODO: route round the parked drones (2).

const W = 16;
const H = 12;
const PIXELS = plan();
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const filled = PIXELS.map(() => false); // pixels I've seen a drone park on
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

  // 2. Where to step next, best first
  // TODO: route round the parked drones instead of flying straight at p
  const wants = [];
  if (p.y !== me.y) wants.push([0, p.y > me.y ? 1 : -1]);
  if (p.x !== me.x) wants.push([p.x > me.x ? 1 : -1, 0]);

  // 3. Give way: enter only an empty cell no lower id that might move is next to
  const canEnter = (x, y) =>
    onMap(x, y) &&
    !nbs.some((n) => me.x + n.dx === x && me.y + n.dy === y) &&
    !nbs.some((n) => !isParked(n) && n.id < id() && dist(me.x + n.dx, me.y + n.dy, x, y) === 1);

  for (const [dx, dy] of wants) {
    if (canEnter(me.x + dx, me.y + dy)) {
      blocked = 0;
      move(dx, dy);
      return;
    }
  }
  // blocked for three ticks: step aside at random, which breaks any standoff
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
