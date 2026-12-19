// decoy: Right of way's rule on the lane route: the lane waits for the drone above (down goes first), but a drone above a row 1 cell is often flying along row 2, and the lanes jam
const me = plan()[id()];

function next(x, y) {
  if (x === me.x) return { x: x, y: y - 1 };
  const east = me.x > x;
  const lane = east ? 1 : 2;
  if (y > lane) return { x: x, y: y - 1 };
  return { x: east ? x + 1 : x - 1, y: y };
}

function step() {
  const { x, y } = pos();
  if (x === me.x && y === me.y) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  const c = next(x, y);
  if (taken(c.x, c.y)) return;
  if (c.y === y && taken(c.x, c.y + 1)) return; // sideways: down goes first, so wait if anyone is above that cell
  move(c.x - x, c.y - y);
}
