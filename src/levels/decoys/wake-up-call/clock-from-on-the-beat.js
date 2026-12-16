// decoy: On the beat's shared clock; with staggered boots the drones' tick counts disagree, so the early ones leave a frame before the late ones arrive
// Every drone counts ticks from its own boot, so the first frame is never held by everyone at once.

const frames = plan().frames;
const BEAT = 20;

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
