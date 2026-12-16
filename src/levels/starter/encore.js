// Encore
// plan() is the clock face: twelve pixels {x, y, r, g, b}, in no useful
// order. Twelve pixels, so twelve drones (ids 0 to 11, counting from 0).
// The drones start in a heap in the staging area (x 2 to 13, y 0 to 2),
// different in every test. Rows 3 and 4 are clear for travelling.
// Radio range is 3: nobody can see the whole heap.
//
// This code is Head count's: count the drones on your left. In a heap,
// different drones see different crowds. Run it and watch.
//
// The plan, in three phases:
// 1. Gossip: until everyone has the same list of who started where.
// 2. Match: everyone sorts that list the same way and takes their pixel.
// 3. Fly in turn: one drone in the air at a time.

const N = plan().length;
const home = pos(); // where I started, read once before anyone moves

let t = 0; // the tick number, the same on every drone

// roster[i]: where drone i started, as x + 16 * y; null: not heard of yet
const roster = [];
for (let i = 0; i < N; i++) roster.push(null);
roster[id()] = home.x + 16 * home.y;

let turn = null; // my place in the launch order, counting from 0
let target = null; // my pixel

// Forward to row 3, along it to the pixel's column, forward into the pixel.
// Safe only if nobody else is in the way.
function flyTo(p) {
  const { x, y } = pos();
  if (x !== p.x) {
    if (y < 3) {
      move(0, 1);
    } else {
      move(x < p.x ? 1 : -1, 0);
    }
  } else if (y < p.y) {
    move(0, 1);
  } else {
    light(p.r, p.g, p.b);
  }
}

function step() {
  t += 1;

  // 1. Gossip
  // TODO: copy in what each neighbour's roster knows, then say yours:
  // broadcast("roster", roster)

  // 2. Match
  if (target === null) {
    // TODO: wait until every roster is complete, then sort it
    let rank = 0;
    for (const n of neighbors()) {
      if (n.dx < 0) rank += 1;
    }
    target = plan()[rank];
  }

  // 3. Fly in turn
  // TODO: wait for your turn
  flyTo(target);
}
