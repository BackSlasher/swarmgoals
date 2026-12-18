// Head count
// Run it: rank stays 0, so every drone heads for the same star, plan()[0].
// The fix: your place in line, counting from 0, is the number of drones
// to your left. neighbors() lists the drones you can hear, and n.dx < 0
// means that drone is somewhere to your left.

// Up here runs once, on the pad, before anyone moves.
let rank = 0; // my place in line: how many drones stand to my left
for (const n of neighbors()) {
  // TODO: every drone to my left pushes me one place further down the line
}
const me = plan()[rank];

function step() {
  const { x, y } = pos();
  light(me.r, me.g, me.b);
  if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  } else if (y < me.y) {
    move(0, 1);
  }
}
