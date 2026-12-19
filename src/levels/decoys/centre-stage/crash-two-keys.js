// decoy: sends both counts, from the left and from the right, one key each; the radio carries one key per tick, so the second broadcast is refused
const PALETTE = plan().palette;

let first = true;
let l = null;
let r = null;

function step() {
  const { y } = pos();
  let seenL = false;
  let seenR = false;
  for (const n of neighbors()) {
    if (n.dx === -1) {
      seenL = true;
      if (l === null && "l" in n.data) l = n.data.l + 1;
    }
    if (n.dx === 1) {
      seenR = true;
      if (r === null && "r" in n.data) r = n.data.r + 1;
    }
  }
  if (first) {
    if (!seenL) l = 0;
    if (!seenR) r = 0;
    first = false;
  }
  if (l !== null) broadcast("l", l);
  if (r !== null) broadcast("r", r);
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
