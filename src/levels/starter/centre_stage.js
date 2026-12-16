// Centre stage
// The mountain is a picture laid flat on the field, its peak pointing away
// from the pad. Each drone flies straight forward from its pad cell, as many
// cells as its place from the NEARER end of the line plus one. The two ends
// fly 1 cell, the next ones in 2, and so on out to the peak. Then it shows
// the colour for that distance: PALETTE[h] for a drone that flies h + 1.
//
// So every drone needs two numbers, both counting from 0:
//   l, its place from the left end, and r, its place from the right end.
// Its distance is Math.min(l, r) + 1. The drone count changes from test to
// test, so r can't be worked out from l: count off from both ends at once.
// The drone with nobody just to its right has r = 0; everyone else takes
// one more than the r of the drone just to its right (n.dx === 1).
//
// This code does the left half: it counts off from the left, then waits for
// an r that never comes. Run it and click a drone to see its l.
//
// The catch: these radios carry ONE key per tick, and its value must fit in
// 3 bytes (a whole number up to 999). A second broadcast() is refused. So
// pack both numbers into one: (l + 1) * 16 + (r + 1), with 0 for "not known
// yet". Math.floor(v / 16) and v % 16 unpack it.

const PALETTE = plan().palette; // PALETTE[h]: the colour for a drone that flies h + 1 cells forward (counting from 0 at the foot)

let l = null; // my place from the left end, counting from 0 (null: not known yet)
let r = null; // my place from the right end

function step() {
  const { y } = pos();
  let seenL = false; // is there a drone just to my left? (n.dx === -1, however far forward it has flown)
  for (const n of neighbors()) {
    if (n.dx === -1) {
      seenL = true;
      if ("l" in n.data) l = n.data.l + 1;
    }
    // TODO: the same for r, from the drone just to my right
  }
  if (!seenL) l = 0; // nobody just to my left: I'm the left end
  // TODO: one key per tick: send l and r packed into one number instead
  if (l !== null) broadcast("l", l);

  if (l !== null && r !== null) {
    const h = Math.min(l, r);
    const c = PALETTE[h];
    if (y <= h) {
      move(0, 1); // fly straight forward along my own column
    } else {
      light(c.r, c.g, c.b);
    }
  }
}
