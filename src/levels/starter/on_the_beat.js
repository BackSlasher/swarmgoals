// On the beat
// plan().frames[k] lists the slots of frame k (frames count from 0), one per
// pad column, left to right: {x, y, r, g, b}. A slot with r = g = b = 0 is dark.
// The pad order changes between tests: id() is not where you start.

let frame = 0;

function mySlot(x) {
  for (const s of plan().frames[frame]) {
    if (s.x === x) return s;
  }
}

function step() {
  const { x, y } = pos();
  const s = mySlot(x);
  if (y < s.y) {
    move(0, 1);
  } else if (y > s.y) {
    move(0, -1);
  } else {
    light(s.r, s.g, s.b);
    // TODO: when should this drone move on to the next frame?
  }
}
