// decoy: flips a coin instead of agreeing who goes first; two drones that both win the toss still take the same cell
function step() {
  const { x, y } = pos();
  if (y === 0) return;
  if (random() < 0.5) return;
  const nbs = neighbors();
  const taken = (cx, cy) => nbs.some((n) => x + n.dx === cx && y + n.dy === cy);
  if (!taken(x, y - 1)) {
    move(0, -1);
  } else if (y === 1 && !taken(x + 1, y)) {
    move(1, 0);
  }
}
