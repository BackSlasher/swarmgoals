// Centre stage
// Run it: the count starts at the left end and runs on past the middle, so the
// line flies out as a ramp, not a mountain; with eight drones or more, the 8th
// from the left gets rank 7 and fails: PALETTE has only 7 colours (0 to 6).
// The approach: count in from both ends at once. A drone only needs the count
// that reaches it first, from the nearer end.

const PALETTE = plan().palette; // PALETTE[rank]: the colour for a drone that flies rank + 1 cells forward

let rank = null; // my place in the line, counting from 0 (null: not known yet)

function step() {
  const { y } = pos();
  if (rank === null) {
    let left = null; // the drone just to my left (n.dx === -1), however far forward it has flown
    for (const n of neighbors()) {
      if (n.dx === -1) left = n;
    }
    // TODO: the drone just to my right too: an end has nobody beside it on one side, and the count can come from either side
    if (left === null) {
      rank = 0; // nobody just to my left: I'm the left end
    } else {
      const l = left.data.rank ?? null; // its rank, or null if it hasn't sent one yet
      if (l !== null) rank = l + 1;
    }
  }
  if (rank === null) return; // no count has reached me yet
  broadcast("rank", rank); // one small number: all the radio carries
  const c = PALETTE[rank];
  light(c.r, c.g, c.b);
  if (y <= rank) move(0, 1); // fly straight forward along my own column
}
