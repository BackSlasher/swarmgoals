// Wake-up call: reference solution.
//
// Slots: every frame has one slot per pad column, so each drone takes the
// slot in its own column and only ever moves forward or back. No two drones can
// meet, whatever order they were loaded in.
//
// Timing: the drones boot at different ticks, so no two tick counts agree.
// Instead, "streak" counts how many ticks in a row this drone has been in
// place, capped by its neighbours' streaks (a neighbour that says nothing yet,
// because it is still booting, or is on an earlier frame counts as 0; one
// already on a later frame as done). So a streak of k means everyone within
// k hops has been in place for a while. Once it is longer than the hold plus
// the time news takes to cross the swarm, the whole swarm has held the frame,
// and this drone moves on.

const frames = plan().frames;
const NEED = plan().hold + frames[0].length + 2;

let frame = 0;
let streak = 0;

function mySlot(x) {
  for (const s of frames[frame]) {
    if (s.x === x) return s;
  }
}

function step() {
  const { x, y } = pos();
  const s = mySlot(x);
  const placed = y === s.y;
  if (placed) {
    let low = NEED;
    for (const n of neighbors()) {
      const nf = n.data.f ?? null; // null: it hasn't broadcast yet (still booting)
      let v = n.data.s ?? 0;
      if (nf === null || nf < frame) {
        v = 0;
      } else if (nf > frame) {
        v = NEED;
      }
      if (v < low) low = v;
    }
    streak = Math.min(NEED, low + 1);
  } else {
    streak = 0;
  }
  broadcast("f", frame);
  broadcast("s", streak);

  if (placed) {
    light(s.r, s.g, s.b);
    status(`frame ${frame}, streak ${streak}`);
    if (streak >= NEED && frame < frames.length - 1) {
      frame += 1;
    }
  } else {
    light(0, 0, 0);
    status(`flying to frame ${frame}`);
    if (y < s.y) {
      move(0, 1);
    } else {
      move(0, -1);
    }
  }
}
