// Out of the van: reference solution.
// My pixel belongs to my pad cell, not my id: the pad starts at x = 3, so the
// drone at x = 3 takes plan()[0]. Read it on the pad, before moving, and keep
// it. Then slide along the pad row to the pixel's column and fly forward.
// Drones keep their left-to-right order and every pixel has its own column,
// so two sliding drones never want the same cell.

const [x0, y0] = pos();
const me = plan()[x0 - 3];

function step() {
  const [x, y] = pos();
  light(me.r, me.g, me.b);
  if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  } else if (y < me.y) {
    move(0, 1);
  }
}
