// Dibs: reference solution.
// Each drone has its own berth, plan()[id()], and flies a fixed route to it:
// down its column to its lane (row 1 going east, row 2 going west), along
// the lane to the berth's column, then down. A neighbour's berth is its own
// business, so I can't tell from where it is which cell it wants next; it
// has to say. Two-phase reservation on a shared clock: on odd ticks each
// drone claims the next cell of its route, if it is free, and broadcasts the
// claim. On even ticks it moves there, unless a neighbour with a lower id
// claimed the same cell; then it waits and claims again. Nobody moves on odd
// ticks, so a cell seen free when claiming is still free when moving, and
// the lower id always wins, so each cell gets one drone.

const me = plan()[id()]; // my berth
let t = 0;
let want = null; // the cell I claimed this round: {x, y}, or null

function next(x, y) {
  if (x === me.x) return { x: x, y: y - 1 };
  const east = me.x > x;
  const lane = east ? 1 : 2;
  if (y > lane) return { x: x, y: y - 1 };
  return { x: east ? x + 1 : x - 1, y: y };
}

function step() {
  t += 1;
  const { x, y } = pos();
  if (x === me.x && y === me.y) return; // home
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  if (t % 2 === 1) {
    const c = next(x, y);
    want = taken(c.x, c.y) ? null : c;
    broadcast("want", want);
  } else if (want !== null) {
    for (const n of nbs) {
      const w = n.data.want ?? null;
      if (w !== null && w.x === want.x && w.y === want.y && n.id < id()) return;
    }
    move(want.x - x, want.y - y);
  }
}
