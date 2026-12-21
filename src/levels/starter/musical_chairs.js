// Musical chairs
// Run Test 2: two drones never get round the parked ones. route() plans
// straight through them: nobody has told it those cells are taken.
// The approach: claim the nearest free pixel (1), follow route() there (2),
// give way to lower ids (3). All three are done below.
// TODO: tell route() which cells to avoid (2).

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

  // 2. The way there, best first
  const wants = route(p.x, p.y, []); // TODO: the cells to avoid, in place of []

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
