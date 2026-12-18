// decoy: Crossing paths' turn-taking: one drone at a time is safe, but eight turns of 16 ticks miss the curfew
const GAP = 16;
let t = 0;

function step() {
  t += 1;
  if (t <= id() * GAP) return;
  const { x, y } = pos();
  if (y === 0) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  if (!taken(x, y - 1)) {
    move(0, -1);
  } else if (y === 1 && !taken(x + 1, y)) {
    move(1, 0);
  }
}
