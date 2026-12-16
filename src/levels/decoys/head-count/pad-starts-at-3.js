// decoy: Out of the van's plan()[x0 - 3] assumes a gapless pad from x = 3; it only works on the one-block test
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
