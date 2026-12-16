// Crossing paths: reference solution.
// Take turns. Drone n waits n * GAP ticks, flies forward to a travel lane
// between the pad and the heart, slides along it to its pixel's column and
// flies forward into the pixel from the near side. GAP is long enough for a
// drone to get through the lane before the next one enters it, and the show
// file lists the farthest pixels first, so a drone on its way out never meets
// a finished one.

const GAP = 8;  // ticks between launches
const LANE = 1; // travel row, nearer the pad than every pixel

let t = 0;

function step() {
  t += 1;
  if (t <= id() * GAP) return; // wait for my turn
  const me = plan()[id()];
  const { x, y } = pos();
  if (x !== me.x && y < LANE) {
    move(0, 1);
  } else if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  } else if (y < me.y) {
    move(0, 1);
  }
}
