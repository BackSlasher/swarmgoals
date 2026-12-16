// decoy: takes turns too quickly (a gap of 1 tick) on one shared lane, so left- and right-loaded drones meet head-on
// The reference solution with GAP = 1.
// Take turns. Drone n waits n * GAP ticks, flies forward to a travel lane
// between the pad and the heart, slides along it to its pixel's column and
// flies forward into the pixel from the near side. GAP is long enough for a
// drone to get through the lane before the next one enters it, and the show
// file lists the farthest pixels first, so a drone on its way out never meets
// a finished one.

const GAP = 1;  // ticks between launches: too short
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
