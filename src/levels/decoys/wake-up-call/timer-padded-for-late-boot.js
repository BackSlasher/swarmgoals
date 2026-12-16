// decoy: a fixed timer long enough to cover a drone booting 90 ticks late; it works, but finishes far past the licence
// Each frame has to last the latest boot plus the flight plus the hold, about 105 ticks, and the late
// drone shows each frame 90 ticks after the others: the finale is held around tick 300.

const frames = plan().frames;
const BEAT = 105;

let frame = 0;
let t = 0;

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
