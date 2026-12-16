// Centre stage: reference solution.
// Every drone needs two numbers: its place from the left end of the line, l,
// and from the right end, r, both counting from 0. It flies min(l, r) + 1
// cells straight forward along its own column and shows that distance's
// colour, so no two drones ever want the same cell. The mountain lies flat
// on the field, its peak pointing away from the pad.
// Both counts ripple along the line as in Count off, one from each end. The
// radio carries one small number per tick, so both travel packed in one:
// (l + 1) * 16 + (r + 1), with 0 for "not known yet" (13 drones: at most 221).
// Nobody leaves the pad until it knows both numbers. Drone k from the left
// learns l on tick k + 1 and r on tick N - k, so neighbours set off a tick
// apart and are never more than one cell apart front to back: the drone
// beside you never leaves radio range, and "nobody just to my left" always
// means "I'm the end".

const PALETTE = plan().palette;

let l = null; // my place from the left end, counting from 0
let r = null; // and from the right end

function step() {
  const { y } = pos();
  let seenL = false;
  let seenR = false;
  for (const n of neighbors()) {
    const w = n.data.v ?? 0;
    if (n.dx === -1) {
      seenL = true;
      if (w >= 16) l = Math.floor(w / 16);
    }
    if (n.dx === 1) {
      seenR = true;
      if (w % 16 > 0) r = w % 16;
    }
  }
  if (!seenL) l = 0;
  if (!seenR) r = 0;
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
