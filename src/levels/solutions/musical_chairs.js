// Musical chairs: reference solution. First come, first served.
//
// Every drone heads for the nearest pixel it hasn't seen filled, parks on it
// and lights up. Three rules keep it safe and moving:
// 1. Claim the nearest free pixel. A pixel is filled once a drone has parked
//    on it (it says so: broadcast("parked", 1)). Pick again every tick: if
//    someone parks on yours first, take the next nearest.
// 2. Route round the filled pixels. A parked drone never moves again, so its
//    cell is as good as a wall: route() goes round the cells it is told to
//    avoid. Drones still moving are left out: they will be gone in a tick.
// 3. Give way to lower ids. Enter a cell only if it is empty and no drone
//    that might move, with a lower id than mine, is next to it: two drones
//    can never pick the same cell. A drone blocked for three ticks steps
//    aside at random, which breaks any standoff.

const PIXELS = plan();
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const filled = PIXELS.map(() => false); // pixels I've seen a drone park on
let target = null; // index of the pixel I'm heading for
let parked = false;
let blocked = 0; // ticks in a row I couldn't move

const dist = (ax, ay, bx, by) => Math.abs(ax - bx) + Math.abs(ay - by);
const onMap = (x, y) => x >= 0 && y >= 0 && x < 16 && y < 12;

function step() {
  broadcast("parked", parked ? 1 : 0);
  if (parked) return;
  const me = pos();
  const nbs = neighbors();
  const isParked = (n) => (n.data.parked ?? 0) === 1;

  // 1. Claim the nearest pixel not seen filled (keep mine on a tie)
  PIXELS.forEach((q, i) => {
    if (nbs.some((n) => isParked(n) && me.x + n.dx === q.x && me.y + n.dy === q.y)) filled[i] = true;
  });
  let best = Infinity;
  PIXELS.forEach((q, i) => {
    const d = dist(me.x, me.y, q.x, q.y) - (i === target ? 0.5 : 0);
    if (!filled[i] && d < best) {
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

  // 2. The way there, best first, round the pixels I've seen filled
  const wants = route(p.x, p.y, PIXELS.filter((q, i) => filled[i]));

  // 3. Give way: enter only an empty cell no lower id that might move is next to
  const canEnter = (x, y) =>
    onMap(x, y) &&
    !nbs.some((n) => me.x + n.dx === x && me.y + n.dy === y) &&
    !nbs.some((n) => !isParked(n) && n.id < id() && dist(me.x + n.dx, me.y + n.dy, x, y) === 1);
  const go = wants.find(([dx, dy]) => canEnter(me.x + dx, me.y + dy));
  if (go !== undefined) {
    blocked = 0;
    move(go[0], go[1]);
    return;
  }
  // blocked for three ticks: step aside at random, which breaks any standoff
  blocked += 1;
  const free = DIRS.filter(([dx, dy]) => canEnter(me.x + dx, me.y + dy));
  if (blocked >= 3 && free.length > 0) {
    const [dx, dy] = free[Math.floor(random() * free.length)];
    blocked = 0;
    move(dx, dy);
  }
}
