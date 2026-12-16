// decoy: moves on once every neighbour it can see has held the frame; drones far from a sleeping drone never see it and leave without it
// Locally consistent, globally wrong: one end of the line is on the next frame while the other still waits.

const frames = plan().frames;

let frame = 0;
let held = 0; // ticks in a row that I and every neighbour I can see were in place

function mySlot(x) {
  for (const s of frames[frame]) {
    if (s.x === x) return s;
  }
}

function step() {
  const { x, y } = pos();
  const s = mySlot(x);
  const placed = y === s.y;
  broadcast("f", frame);
  broadcast("ok", placed);
  if (placed) {
    light(s.r, s.g, s.b);
    let ready = true;
    for (const n of neighbors()) {
      const nf = n.data.f ?? null;
      if (nf === null || nf < frame || (nf === frame && !(n.data.ok ?? false))) ready = false;
    }
    held = ready ? held + 1 : 0;
    if (held >= plan().hold && frame < frames.length - 1) {
      frame += 1;
      held = 0;
    }
  } else {
    light(0, 0, 0);
    held = 0;
    if (y < s.y) {
      move(0, 1);
    } else {
      move(0, -1);
    }
  }
}
