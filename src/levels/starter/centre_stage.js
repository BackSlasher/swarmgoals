// Centre stage
// Run it: this counts off from the left (l), then waits for an r that
// never comes. Click a drone to see its l.
// The fix: count off from both ends at once, and since the radio carries
// one number per tick, pack l and r into one: (l + 1) * 16 + (r + 1).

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
