// On the beat
// Run it: the drones fly to the first frame and stay there. Each drone
// keeps its pad column in every frame, so it only flies forward and back.
// The fix: a clock. Give each frame a fixed number of ticks, enough to fly
// there and hold it for plan().hold ticks, then everyone moves on together.

let frame = 0; // the frame being shown, counting from 0
let t = 0; // a tick count: the same on every drone, because they all start on the same tick

function mySlot(x) {
  for (const s of plan().frames[frame]) {
    if (s.x === x) return s;
  }
}

function step() {
  // TODO: keep time. Count this tick in t, and when the frame's ticks are up,
  // move on to the next frame (but not past the last one) and start t again.
  const { x, y } = pos();
  const s = mySlot(x);
  if (y < s.y) {
    move(0, 1);
  } else if (y > s.y) {
    move(0, -1);
  } else {
    light(s.r, s.g, s.b);
  }
}
