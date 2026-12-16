// decoy: claims a cell and moves on the same tick; the claim reaches the neighbours a tick too late to stop them
function step() {
  const { x, y } = pos();
  if (y === 0) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  let want = null;
  if (!taken(x, y - 1)) {
    want = { x: x, y: y - 1 };
  } else if (y === 1 && !taken(x + 1, y)) {
    want = { x: x + 1, y: y };
  }
  broadcast("want", want);
  if (want === null) return;
  for (const n of nbs) {
    const w = n.data.want ?? null;
    if (w !== null && w.x === want.x && w.y === want.y && n.id < id()) return;
  }
  move(want.x - x, want.y - y);
}
