// decoy: finds both ends, but takes a count from the left only; that count runs on past the middle, so the right half flies out as a ramp, and with nine drones or more the 8th from the left runs out of colours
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
      if (l !== null) rank = l + 1;
    }
  }
  if (rank === null) return;
  broadcast("rank", rank);
  const c = PALETTE[rank];
  light(c.r, c.g, c.b);
  if (y <= rank) move(0, 1);
}
