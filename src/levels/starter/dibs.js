// Dibs
// Each drone takes the next cell of its route to its berth, next(x, y), if it
// is free. Run it: two drones can pick the same empty cell.
// The fix: call dibs. Odd ticks: claim the next cell, broadcast("want", want).
// Even ticks: move to it, unless a lower id claimed the same cell.

const me = plan()[id()]; // my berth: {x, y}, with y = 0
let t = 0;               // the tick number, the same on every drone
let want = null;         // the cell I claimed this round: {x, y}, or null

// The next cell on my route from (x, y): down to my lane (row 1 going east,
// row 2 going west), along it to my berth's column, then down.
function next(x, y) {
  if (x === me.x) return { x: x, y: y - 1 }; // above my berth: straight down
  const east = me.x > x;
  const lane = east ? 1 : 2;                   // east along row 1, west along row 2
  if (y > lane) return { x: x, y: y - 1 };     // down my column to my lane
  return { x: east ? x + 1 : x - 1, y: y };    // along the lane
}

function step() {
  t += 1;
  const { x, y } = pos();
  if (x === me.x && y === me.y) return; // home
  const nbs = neighbors();
  // Is there a drone on cell (cx, cy)? Neighbour n is on (x + n.dx, y + n.dy).
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);

  // TODO: odd ticks: claim the next cell; even ticks: move, unless a lower id claimed it too
  const c = next(x, y);
  if (!taken(c.x, c.y)) {
    move(c.x - x, c.y - y);
  }
}
