// decoy: flies straight down its column and waits when the cell below is taken; a drone above a landed one hovers on row 1 for ever
function step() {
  const { x, y } = pos();
  if (y === 0) return;
  for (const n of neighbors()) {
    if (n.dx === 0 && n.dy === -1) return;
  }
  move(0, -1);
}
