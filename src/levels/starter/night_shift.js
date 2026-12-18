// Night shift
// Each robot drives forward up its aisle, then turns into its bay. Run it: the
// pallets aren't in the plan, and every robot drives into one.
// The approach: look before you move. If sense() shows something on the cell
// ahead, step into the other lane of your aisle instead.

const bay = plan()[id()]; // this robot's charging bay, {x, y} (ids count from 0)

function step() {
  const { x, y } = pos();
  if (x === bay.x && y === bay.y) return; // parked
  if (y === bay.y) {
    move(Math.sign(bay.x - x), 0); // the bay's row: turn into the bay
    return;
  }
  // TODO: if something is on the cell ahead (an entry of sense() with dx 0, dy 1),
  // step into the other lane: right if nothing is on your right, else left.
  move(0, 1); // forward
}
