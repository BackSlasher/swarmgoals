// Dibs: reference solution.
// Two-phase reservation on a shared clock. Every drone starts on the same
// tick, so t is the same everywhere. On odd ticks each drone picks the cell
// it wants (straight down if that cell is free, else one step east along
// row 1) and says so. On even ticks it moves there, unless a neighbour with
// a lower id said it wanted the same cell; then it waits and asks again.
// Nobody moves on odd ticks, so the cells seen when choosing are still the
// cells there when moving. Only row 1 cells are ever wanted twice: by the
// drone above and by the drone on the left, and the lower id wins.

let t = 0;
let want = null; // the cell I claimed this round: {x, y}, or null

function step() {
  t += 1;
  const { x, y } = pos();
  if (y === 0) return; // landed on the pier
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
      if (w !== null && w.x === want.x && w.y === want.y && n.id < id()) return;
    }
    move(want.x - x, want.y - y);
  }
}
