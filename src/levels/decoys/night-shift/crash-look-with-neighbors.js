// decoy: looks ahead with neighbors(), which lists robots only: it never sees a pallet and drives into one
const bay = plan()[id()];

function step() {
  const { x, y } = pos();
  if (x === bay.x && y === bay.y) return;
  if (y === bay.y) {
    move(Math.sign(bay.x - x), 0);
    return;
  }
  const ahead = neighbors().some((n) => n.dx === 0 && n.dy === 1);
  if (!ahead) move(0, 1);
  else move(x % 3 === 1 ? 1 : -1, 0);
}
