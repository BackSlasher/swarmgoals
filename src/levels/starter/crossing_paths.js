// Crossing paths
// This is the sunrise's code: fly out, then slide across. Run it: drones
// from the two ends of the pad meet in the middle of the heart.
// The fix: launch the drones one at a time, GAP ticks apart.
//
// Code up here runs once per drone, when it loads. step() runs every tick.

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
