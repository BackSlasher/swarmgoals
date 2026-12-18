// decoy: Right of way's rule, walking to my own berth: down to row 1, then along it toward the berth; down goes first, but a drone going east and one going west meet in the same cell
const me = plan()[id()];

function step() {
  const { x, y } = pos();
  if (x === me.x && y === me.y) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  if (x === me.x || y > 1) {
    if (!taken(x, y - 1)) move(0, -1); // down has right of way
  } else {
    const s = me.x > x ? 1 : -1; // along row 1 toward my berth
    if (!taken(x + s, y) && !taken(x + s, y + 1)) move(s, 0); // only into a cell nobody is directly above
  }
}
