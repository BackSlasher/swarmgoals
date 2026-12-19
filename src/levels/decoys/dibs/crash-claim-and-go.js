// decoy: the radio done wrong: claims a cell and moves on the same tick; the claim reaches the neighbours a tick too late to stop them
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
  const want = taken(c.x, c.y) ? null : c;
  broadcast("want", want);
  if (want === null) return;
  for (const n of nbs) {
    const w = n.data.want ?? null;
    if (w !== null && w.x === want.x && w.y === want.y && n.id < id()) return;
  }
  move(want.x - x, want.y - y);
}
