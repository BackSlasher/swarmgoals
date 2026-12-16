// Head count
// Out of the van's trick, plan()[x0 - 3], assumed the pad started at x = 3
// with no gaps. Tonight the drones sit wherever the quay is dry.
//
// plan()[k] is the k-th star from the left, counting from 0.
// neighbors() lists every drone your radio can hear. Each entry n has
// n.id, n.dx and n.dy: where that drone is, relative to you.
// n.dx < 0 means it is somewhere to your left.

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
