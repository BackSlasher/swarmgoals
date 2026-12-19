// decoy: sends both counts in one key, as an array; [l, r] is at least 5 bytes as JSON and the radio carries 3
const PALETTE = plan().palette;

let first = true;
let l = null;
let r = null;

function step() {
  const { y } = pos();
  let seenL = false;
  let seenR = false;
  for (const n of neighbors()) {
    const pair = n.data.lr ?? [null, null];
    if (n.dx === -1) {
      seenL = true;
      if (l === null && pair[0] !== null) l = pair[0] + 1;
    }
    if (n.dx === 1) {
      seenR = true;
      if (r === null && pair[1] !== null) r = pair[1] + 1;
    }
  }
  if (first) {
    if (!seenL) l = 0;
    if (!seenR) r = 0;
    first = false;
  }
  broadcast("lr", [l, r]);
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
