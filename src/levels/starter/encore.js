// Encore
// Run it: each drone counts only the drones it can hear, so they point the
// hand at different hours, and they all take off at once.
// The approach: gossip a roster until every drone has the same list, count
// it, sort it the same way everywhere, then fly in turn.
// TODO: the three phases below.

const MAX = 12; // the dial has twelve hours, so at most twelve drones
const home = pos(); // where I started, read once before anyone moves

let t = 0; // the tick number, the same on every drone

// roster[i]: where drone i started, as x + 16 * y; null: not heard of
const roster = [];
for (let i = 0; i < MAX; i++) roster.push(null);
roster[id()] = home.x + 16 * home.y;

let turn = null; // my place in the launch order, counting from 0
let target = null; // my pixel, or null: the face doesn't need me

// Forward to row 3, along it to the pixel's column, forward into the pixel.
// Row 3 is clear for travelling. Safe only if nobody else is in the way.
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

  // 2. Count and match, once
  if (turn === null) {
    // TODO: wait until every roster is complete; count and sort it
    const count = neighbors().length + 1; // only the drones I can hear
    turn = id();
    const pixels = plan().faces[count];
    if (turn < pixels.length) target = pixels[turn];
  }
  if (target === null) return; // not needed: stay dark

  // 3. Fly in turn
  // TODO: wait for your turn
  flyTo(target);
}
