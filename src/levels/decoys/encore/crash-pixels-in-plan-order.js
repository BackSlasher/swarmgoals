// decoy: fills the pixels in plan order, not farthest first, so a drone flies up a column into a pixel that is already filled
const N = plan().length; // twelve pixels, so twelve drones
const GAP = 20; // ticks between launches: longer than the longest flight
const TRAVEL_ROW = 3;
const home = pos();

const roster = [];
for (let i = 0; i < N; i++) roster.push(null);
roster[id()] = home.x + 16 * home.y;

let t = 0;
let turn = null; // my place in the launch order, counting from 0
let target = null; // my pixel

// front row first, then left to right
const byRowThenX = (a, b) => b.y - a.y || a.x - b.x;

function step() {
  t += 1;

  // 1. Gossip
  for (const n of neighbors()) {
    const theirs = n.data.roster ?? null;
    if (theirs === null) continue;
    for (let i = 0; i < N; i++) {
      if (roster[i] === null) roster[i] = theirs[i];
    }
  }
  broadcast("roster", roster);
  if (t <= N) return;

  // 2. Match, once
  if (target === null) {
    const drones = roster.map((c, i) => ({ id: i, x: c % 16, y: Math.floor(c / 16) }));
    drones.sort(byRowThenX);
    turn = drones.findIndex((d) => d.id === id());
    const pixels = plan();
    target = pixels[turn];
  }

  // 3. Fly in turn
  if (t <= N + turn * GAP) return;
  const { x, y } = pos();
  if (x !== target.x) {
    if (y < TRAVEL_ROW) {
      move(0, 1);
    } else {
      move(x < target.x ? 1 : -1, 0);
    }
  } else if (y < target.y) {
    move(0, 1);
  } else {
    light(target.r, target.g, target.b);
  }
}
