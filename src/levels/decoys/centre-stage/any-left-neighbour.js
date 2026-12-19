// decoy: takes the count from any drone on that side, not the one just beside it; at range 2 the drone two cells away answers first, so two drones share a place
const PALETTE = plan().palette;

let rank = null;

function step() {
  const { y } = pos();
  if (rank === null) {
    let left = null;
    let right = null;
    for (const n of neighbors()) {
      if (n.dx < 0 && (left === null || (n.data.rank ?? null) !== null)) left = n;
      if (n.dx > 0 && (right === null || (n.data.rank ?? null) !== null)) right = n;
    }
    if (left === null || right === null) {
      rank = 0;
    } else {
      const l = left.data.rank ?? null;
      const r = right.data.rank ?? null;
      if (l !== null) rank = l + 1;
      else if (r !== null) rank = r + 1;
    }
  }
  if (rank === null) return;
  broadcast("rank", rank);
  const c = PALETTE[rank];
  light(c.r, c.g, c.b);
  if (y <= rank) move(0, 1);
}
