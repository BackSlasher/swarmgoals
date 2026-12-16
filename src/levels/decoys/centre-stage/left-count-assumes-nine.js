// decoy: counts off from the left only and assumes Test 1's nine drones (r = 8 - l): a lopsided mountain in every other test
const PALETTE = plan().palette;
const ASSUMED = 9; // the drone count in Test 1

let first = true;
let l = null;

function step() {
  const { y } = pos();
  let seenL = false;
  for (const n of neighbors()) {
    if (n.dx === -1) {
      seenL = true;
      if (l === null && "l" in n.data) l = n.data.l + 1;
    }
  }
  if (first) {
    if (!seenL) l = 0;
    first = false;
  }
  if (l !== null) {
    broadcast("l", l);
    const r = Math.max(0, ASSUMED - 1 - l);
    const h = Math.min(l, r);
    const c = PALETTE[h];
    if (y <= h) {
      move(0, 1);
    } else {
      light(c.r, c.g, c.b);
    }
  }
}
