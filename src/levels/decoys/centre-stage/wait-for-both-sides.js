// decoy: waits to hear a rank from both sides and takes the smaller; the drones next to the ends wait on drones that are waiting on them, so only the two ends ever leave the pad
const PALETTE = plan().palette;

let rank = null;

function step() {
  const { y } = pos();
  if (rank === null) {
    let left = null;
    let right = null;
    for (const n of neighbors()) {
      if (n.dx === -1) left = n;
      if (n.dx === 1) right = n;
    }
    if (left === null || right === null) {
      rank = 0;
    } else {
      const l = left.data.rank ?? null;
      const r = right.data.rank ?? null;
      if (l !== null && r !== null) rank = Math.min(l, r) + 1;
    }
  }
  if (rank === null) return;
  broadcast("rank", rank);
  const c = PALETTE[rank];
  light(c.r, c.g, c.b);
  if (y <= rank) move(0, 1);
}
