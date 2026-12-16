// Dibs
// The wind left the drones over the water, scattered differently in every
// test. Land them on the pier: row 0, the near edge.
//
// This code nearly works. Each drone flies straight down its column; if the
// pier cell below is taken, it sidesteps east along row 1 until it finds a
// free one. Run it: now and then two drones pick the same empty cell.
//
// The fix: call dibs before you move. Every drone starts on the same tick,
// so t is a clock everyone shares.
// - Odd ticks: nobody moves. Pick the cell you want and say so:
//   broadcast("want", want).
// - Even ticks: move to it, unless a neighbour with a lower id wanted the
//   same cell. Then wait, and try again next round.

let t = 0;       // the tick number, the same on every drone
let want = null; // the cell I claimed this round: {x, y}, or null

function step() {
  t += 1;
  const { x, y } = pos();
  if (y === 0) return; // landed
  const nbs = neighbors();
  // Is there a drone on cell (cx, cy)? Neighbour n is on (x + n.dx, y + n.dy).
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);

  // TODO: odd ticks: claim a cell; even ticks: move, unless a lower id claimed it too
  if (!taken(x, y - 1)) {
    move(0, -1); // straight down
  } else if (y === 1 && !taken(x + 1, y)) {
    move(1, 0); // the pier below is taken: sidestep east along row 1
  }
}
