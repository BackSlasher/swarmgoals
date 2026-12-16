// Head count: reference solution.
// Every drone can hear every other one, so my place in line, counting from 0,
// is the number of drones to my left. Count once, on the pad, and keep the star.
// Then slide along the pad row to the star's column and fly forward; the
// left-to-right order never changes, so nobody gets in anybody's way.

let rank = 0;
for (const n of neighbors()) {
  if (n.dx < 0) rank += 1;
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
