// decoy: gives way at the merge but always looks west, as if both lanes ran east; row 2 runs west, so a drone coming down into it meets the lane traffic from the other side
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
  if (c.x === x && c.y === 1 && taken(c.x - 1, 1)) return;
  if (c.x === x && c.y === 2 && taken(c.x - 1, 2)) return;
  move(c.x - x, c.y - y);
}
