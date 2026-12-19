// Merge
// Run it: each drone takes the next cell of its route whenever it is free, and
// in Test 1 a drone flying along row 2 and one coming down into it take the same cell.
// The approach: the route keeps to one-way lanes (row 1 east, row 2 west), so the
// lane goes first: coming down into a lane, wait while a drone is on the cell
// before yours in it. TODO: give way at the merge, then move.

const me = plan()[id()]; // my berth: {x, y}, with y = 0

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
  const { x, y } = pos();
  if (x === me.x && y === me.y) return; // home
  const nbs = neighbors();
  // Is there a drone on cell (cx, cy)? Neighbour n is on (x + n.dx, y + n.dy).
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);

  const c = next(x, y);
  if (taken(c.x, c.y)) return; // someone is there: wait
  // TODO: coming down into a lane (c.x === x)? Wait if a lane drone could take c first
  move(c.x - x, c.y - y);
}
