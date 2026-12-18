// decoy: flips a coin instead of talking; two drones that both win the toss still take the same cell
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
  if (random() < 0.5) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  const c = next(x, y);
  if (!taken(c.x, c.y)) move(c.x - x, c.y - y);
}
