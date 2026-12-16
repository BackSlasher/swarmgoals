// Crossing paths
// This is what worked for the sunrise: fly out, then slide across.
// Run it once and watch what happens in the middle of the heart.
//
// Code up here runs once per drone, when it loads.
// step() runs every tick.

const me = plan()[id()]; // my pixel: {x, y}
const GAP = 8;           // ticks between one drone's launch and the next
let t = 0;               // ticks so far: the same on every drone

function step() {
  t += 1;
  // TODO: wait for your turn. Drone 0 goes first, then drone 1, ...

  const { x, y } = pos();
  if (y < me.y) {
    move(0, 1);
  } else if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  }
}
