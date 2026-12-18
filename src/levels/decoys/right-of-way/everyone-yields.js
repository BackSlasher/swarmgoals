// decoy: claims a cell and backs off whenever anyone else wants it too; with no tie-break both drones back off every round and nobody gets it
let t = 0;
let want = null;

function step() {
  t += 1;
  const { x, y } = pos();
  if (y === 0) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  if (t % 2 === 1) {
    want = null;
    if (!taken(x, y - 1)) {
      want = { x: x, y: y - 1 };
    } else if (y === 1 && !taken(x + 1, y)) {
      want = { x: x + 1, y: y };
    }
    broadcast("want", want);
  } else if (want !== null) {
    for (const n of nbs) {
      const w = n.data.want ?? null;
      if (w !== null && w.x === want.x && w.y === want.y) return;
    }
    move(want.x - x, want.y - y);
  }
}
