// decoy: priority by id instead of by lane: never moves into a cell that a lower-id drone (not yet landed) touches, diagonals included; even more waiting, and the swarm jams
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
  for (const n of nbs) {
    const cx = x + n.dx;
    const cy = y + n.dy;
    if (n.id < id() && cy > 0 && Math.max(Math.abs(cx - c.x), Math.abs(cy - c.y)) <= 1) return; // a lower id close by may be heading there
  }
  move(c.x - x, c.y - y);
}
