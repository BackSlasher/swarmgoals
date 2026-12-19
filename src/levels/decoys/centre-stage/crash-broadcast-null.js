// decoy: says its rank every tick, known or not; until a count reaches it, its rank is null, 4 bytes as JSON, and the radio refuses it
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
      if (l !== null) rank = l + 1;
      else if (r !== null) rank = r + 1;
    }
  }
  broadcast("rank", rank);
  if (rank === null) return;
  const c = PALETTE[rank];
  light(c.r, c.g, c.b);
  if (y <= rank) move(0, 1);
}
