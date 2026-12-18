// Right of way: reference solution.
// A rule of the road, no radio. Every drone runs this same code and can see
// its neighbours, so a fixed priority decides who goes first: down has right
// of way. A drone flies straight down its column. Only on row 1, with the
// pier below taken, does it sidestep east, and only into a cell that nobody
// is directly above: that drone may be coming down into it this tick. The
// only cell two drones could want at once is a row 1 cell, wanted from above
// and from the left, and the rule gives it to the drone above.

function step() {
  const { x, y } = pos();
  if (y === 0) return; // landed on the pier
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  if (!taken(x, y - 1)) {
    move(0, -1); // straight down
  } else if (y === 1 && !taken(x + 1, y) && !taken(x + 1, y + 1)) {
    move(1, 0); // sidestep east: nobody above that cell, so nobody is coming down into it
  }
}
