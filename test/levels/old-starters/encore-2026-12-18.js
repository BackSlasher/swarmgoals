// Encore
// This is Head count's code. Run it: in a heap, different drones see
// different crowds, pick clashing pixels and collide within a few ticks.
// The fix, in three phases (the TODOs below): gossip until everyone has the
// same list of who started where; all sort it the same way and take their
// pixels; then fly in turn.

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
// Rows 3 and 4 are clear for travelling.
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
