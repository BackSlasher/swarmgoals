// Night shift: reference solution.
// Look before you move: forward while the cell ahead is clear; otherwise step
// into the other lane of the aisle (pallets in an aisle are at least two rows
// apart, so it is clear there). On the bay's row, turn into the bay.

const bay = plan()[id()]; // this drone's charging bay, {x, y}

function step() {
  const { x, y } = pos();
  if (x === bay.x && y === bay.y) return; // parked
  if (y === bay.y) {
    move(Math.sign(bay.x - x), 0);
    return;
  }
  const seen = sense();
  const blocked = (dx, dy) => seen.some((s) => s.dx === dx && s.dy === dy);
  if (!blocked(0, 1)) move(0, 1);
  else if (!blocked(1, 0)) move(1, 0);
  else move(-1, 0);
}
