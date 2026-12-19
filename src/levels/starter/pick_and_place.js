// Pick and place
// Each drone drives in under the stack to its order, lifts it, and backs out
// the way it came. Run it: a drone carrying a shelf can't pass under another.
// The approach: two routes, and carrying() picks one. Carrying, go round by
// the far aisle and column 6; take turns at the station, as in 1-2.

const order = plan().orders[id()]; // my order: {shelf, home: {x, y}} (ids count from 0)
const station = plan().station;    // {x, y}: entered only from the cell in front of it
const GAP = 30;                    // ticks between one drone's turn and the next
let t = 0;                         // ticks so far: the same on every drone
let picked = false;                // has my shelf been on the station yet?

function step() {
  t += 1;
  // TODO: wait for your turn: drone 0 goes first, then drone 1, ...
  const { x, y } = pos();
  if (x === station.x && y === station.y) picked = true;

  if (carrying() === null) {
    if (picked) return; // done: parked under my shelf
    // empty: forward to the row behind my order, across under the stack, in, lift
    if (y < order.home.y - 1) move(0, 1);
    else if (x !== order.home.x) move(Math.sign(order.home.x - x), 0);
    else if (y < order.home.y) move(0, 1);
    else lift();
  } else if (!picked) {
    // TODO: carrying, the stack is in the way: go round by the far aisle instead
    if (y > 1) move(0, -1); // back the way I came...
    else if (x < station.x) move(1, 0); // ...along the front aisle
    else move(0, -1); // into the station
  } else {
    // TODO: take it home the same way round, and drop() it in its home cell
  }
}
