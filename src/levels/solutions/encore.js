// Encore: reference solution.
//
// 1. Gossip. Every drone keeps a roster: roster[i] is where drone i started,
//    packed as x + 16 * y (null until heard of). Each tick it copies in what
//    its neighbours know and says the whole roster again. The heap is
//    connected and has N drones, so after N ticks every roster is complete,
//    and they are all the same.
// 2. Match. Everyone sorts the same roster the same way: front row (largest
//    y) first, then left to right. That is the launch order. The pixels are
//    sorted the same way, farthest first. The k-th drone to launch takes the
//    k-th pixel. Same data, same code, same answer: nobody has to negotiate.
// 3. Fly in turn, GAP ticks apart: forward to travel row 3, along it to the
//    pixel's column, forward into the pixel. The front row leaves first, so
//    the cells ahead of a waiting drone are already empty; far pixels fill
//    first, so nobody flies through a filled pixel; and GAP is longer than
//    any flight, so only one drone is in the air at a time.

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
    const pixels = plan().slice().sort(byRowThenX);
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
