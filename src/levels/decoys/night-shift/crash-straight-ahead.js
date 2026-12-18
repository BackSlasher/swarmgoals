// decoy: the starter's idea without looking: forward to the bay's row; every robot with a pallet in its lane drives into it
const bay = plan()[id()];

function step() {
  const { x, y } = pos();
  if (x === bay.x && y === bay.y) return;
  if (y === bay.y) move(Math.sign(bay.x - x), 0);
  else move(0, 1);
}
