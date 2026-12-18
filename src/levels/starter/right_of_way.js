// Right of way
// Each drone flies down its column; on row 1, with the pier below taken, it
// sidesteps east. Run it: a drone coming down and one sidestepping can take
// the same row 1 cell.
// The fix: down goes first. Only sidestep into a cell nobody is directly above.

function step() {
  const { x, y } = pos();
  if (y === 0) return; // landed
  const nbs = neighbors();
  // Is there a drone on cell (cx, cy)? Neighbour n is on (x + n.dx, y + n.dy).
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);

  if (!taken(x, y - 1)) {
    move(0, -1); // straight down
  } else if (y === 1 && !taken(x + 1, y)) { // TODO: ...and nobody is directly above (x + 1, y)
    move(1, 0); // the pier below is taken: sidestep east along row 1
  }
}
