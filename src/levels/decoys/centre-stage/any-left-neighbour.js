// decoy: takes the count from any neighbour on that side, not the one just beside it; at range 2 the drone two cells away answers first, so two drones share a place
const PALETTE = plan().palette;

let first = true;
let l = null;
let r = null;

function step() {
  const { y } = pos();
  let seenL = false;
  let seenR = false;
  for (const n of neighbors()) {
    const w = n.data.v ?? 0;
    if (n.dx < 0) {
      seenL = true;
      if (l === null && w >= 16) l = Math.floor(w / 16);
    }
    if (n.dx > 0) {
      seenR = true;
      if (r === null && w % 16 > 0) r = w % 16;
    }
  }
  if (first) {
    if (!seenL) l = 0;
    if (!seenR) r = 0;
    first = false;
  }
  let v = 0;
  if (l !== null) v += (l + 1) * 16;
  if (r !== null) v += r + 1;
  broadcast("v", v);
  if (l !== null && r !== null) {
    const h = Math.min(l, r);
    const c = PALETTE[h];
    if (y <= h) {
      move(0, 1);
    } else {
      light(c.r, c.g, c.b);
    }
  }
}
