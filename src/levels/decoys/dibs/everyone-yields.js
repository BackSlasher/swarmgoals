// decoy: the radio done wrong: claims a cell and backs off whenever anyone else wants it too; with no tie-break both drones back off every round and nobody gets it
const me = plan()[id()];

function next(x, y) {
  if (x === me.x) return { x: x, y: y - 1 };
  const east = me.x > x;
  const lane = east ? 1 : 2;
  if (y > lane) return { x: x, y: y - 1 };
  return { x: east ? x + 1 : x - 1, y: y };
}

let t = 0;
let want = null;

function step() {
  t += 1;
  const { x, y } = pos();
  if (x === me.x && y === me.y) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  if (t % 2 === 1) {
    const c = next(x, y);
    want = taken(c.x, c.y) ? null : c;
    broadcast("want", want);
  } else if (want !== null) {
    for (const n of nbs) {
      const w = n.data.want ?? null;
      if (w !== null && w.x === want.x && w.y === want.y) return;
    }
    move(want.x - x, want.y - y);
  }
}
