// Merge: reference solution.
// Each drone has its own berth, plan()[id()], and flies a fixed route to it:
// down its column to its lane (row 1 going east, row 2 going west), along
// the lane to the berth's column, then down. No radio: the lanes are one-way,
// so where a drone is says which cell it can take next. A cell can be entered
// from above, or, in a lane, from the cell before it (west of it in row 1,
// east of it in row 2). The lane goes first: a drone coming down into a lane
// waits while a drone is on the cell before its own. Each cell then has one
// drone that may enter it on any tick, and the lane never waits, so nothing
// jams.

const me = plan()[id()]; // my berth

function next(x, y) {
  if (x === me.x) return { x: x, y: y - 1 };
  const east = me.x > x;
  const lane = east ? 1 : 2;
  if (y > lane) return { x: x, y: y - 1 };
  return { x: east ? x + 1 : x - 1, y: y };
}

function step() {
  const { x, y } = pos();
  if (x === me.x && y === me.y) return; // home
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  const c = next(x, y);
  if (taken(c.x, c.y)) return;
  if (c.x === x && c.y === 1 && taken(c.x - 1, 1)) return; // row 1 runs east: give way to the drone west of c
  if (c.x === x && c.y === 2 && taken(c.x + 1, 2)) return; // row 2 runs west: give way to the drone east of c
  move(c.x - x, c.y - y);
}
