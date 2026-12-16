// On the beat: reference solution.
//
// Slots: every frame has one slot per pad column, so each drone takes the
// slot in its own column and only ever moves forward or back. No two drones can
// meet, whatever order they were loaded in.
//
// Timing: every drone starts on the same tick, so counting ticks gives the
// whole swarm one clock. Each frame gets BEAT ticks: at most 7 to fly there,
// 10 to hold it, and a little spare. After the finale everyone stays put.

const frames = plan().frames;
const BEAT = 20;

let frame = 0;
let t = 0; // ticks since this frame started, the same on every drone

function mySlot(x) {
  for (const s of frames[frame]) {
    if (s.x === x) return s;
  }
}

function step() {
  t += 1;
  if (t > BEAT && frame < frames.length - 1) {
    frame += 1;
    t = 0;
  }
  const { x, y } = pos();
  const s = mySlot(x);
  if (y < s.y) {
    light(0, 0, 0);
    move(0, 1);
  } else if (y > s.y) {
    light(0, 0, 0);
    move(0, -1);
  } else {
    light(s.r, s.g, s.b);
  }
}
