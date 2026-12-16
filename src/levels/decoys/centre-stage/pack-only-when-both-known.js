// decoy: packs l * 16 + r but only says anything once it knows both; nobody knows both until a neighbour has spoken, so the line waits forever
const PALETTE = plan().palette;

let l = null;
let r = null;

function step() {
  const { y } = pos();
  let seenL = false;
  let seenR = false;
  for (const n of neighbors()) {
    if (!("v" in n.data)) continue;
    const w = n.data.v;
    if (n.dx === -1) l = Math.floor(w / 16) + 1;
    if (n.dx === 1) r = (w % 16) + 1;
  }
  for (const n of neighbors()) {
    if (n.dx === -1) seenL = true;
    if (n.dx === 1) seenR = true;
  }
  if (!seenL) l = 0;
  if (!seenR) r = 0;
  if (l !== null && r !== null) {
    broadcast("v", l * 16 + r);
    const h = Math.min(l, r);
    const c = PALETTE[h];
    if (y <= h) {
      move(0, 1);
    } else {
      light(c.r, c.g, c.b);
    }
  }
}
