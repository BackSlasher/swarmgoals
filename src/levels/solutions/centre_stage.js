// Centre stage: reference solution.
// A drone needs one number: its place from the nearer end of the line, its
// rank, counting from 0. It flies rank + 1 cells straight forward along its
// own column and shows PALETTE[rank], so no two drones ever want the same
// cell. The mountain lies flat on the field, its peak pointing away from the
// pad.
// A drone with nobody just to its left or just to its right is an end:
// rank 0. Everyone else takes the first rank it hears from the drone just
// beside it, plus one. Both ends start counting on tick 1 and each count moves
// one drone per tick, so the count from the nearer end always arrives first
// (in the middle of an odd line both arrive together, with the same number).
// The radio carries one small number per tick, and one is all a drone sends.
// A drone leaves as soon as it has its rank, and the drone beside it on the
// inner side gets its rank a tick later, so neighbours are never more than a
// cell apart front to back: always in radio range.

const PALETTE = plan().palette;

let rank = null; // my place from the nearer end, counting from 0 (null: not known yet)

function step() {
  const { y } = pos();
  if (rank === null) {
    let left = null; // the drone just to my left, however far forward it has flown
    let right = null;
    for (const n of neighbors()) {
      if (n.dx === -1) left = n;
      if (n.dx === 1) right = n;
    }
    if (left === null || right === null) {
      rank = 0; // nobody beside me on one side: I'm an end
    } else {
      const l = left.data.rank ?? null;
      const r = right.data.rank ?? null;
      if (l !== null) rank = l + 1;
      else if (r !== null) rank = r + 1;
    }
  }
  if (rank === null) return; // no count has reached me yet (and null is 4 bytes: too big to send)
  broadcast("rank", rank);
  const c = PALETTE[rank];
  light(c.r, c.g, c.b);
  if (y <= rank) move(0, 1); // fly straight forward along my own column
}
