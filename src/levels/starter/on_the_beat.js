// On the beat
// plan().frames[k] lists the slots of frame k (frames count from 0), one per
// pad column, left to right: {x, y, r, g, b}. A slot with r = g = b = 0 is dark.
// The pad order changes between tests: id() is not where you start. But your
// pad column is your column in every frame, so you only fly forward and back.
//
// The plan: every drone switches on at the same tick, so a tick count of your
// own is a clock the whole swarm shares. Give each frame a fixed number of
// ticks, enough for every drone to get there and hold it for plan().hold
// ticks, and then everyone moves on together. After the last frame, just stay.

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
