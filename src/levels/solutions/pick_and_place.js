// Pick and place: reference solution.
// Two routes, switched on carrying(). Empty, drive in under the stack to the
// order's home cell and lift it. Carrying, the stack is in the way: forward
// into the far aisle, right to column 6 and down it to the station; once the
// shelf has been there, back up column 6, left along the far aisle, into the
// home cell, and drop it. The station has one way in, so the drones take
// turns, GAP ticks apart (1-2's turns by id): a whole job takes at most 30.

const order = plan().orders[id()]; // {shelf, home: {x, y}}
const station = plan().station;    // {x, y}
const FAR = 6;                     // the far aisle's row
const GAP = 30;                    // ticks between one drone's turn and the next
let t = 0;
let picked = false;

function step() {
  t += 1;
  if (t <= id() * GAP) return; // wait for my turn
  const { x, y } = pos();
  if (x === station.x && y === station.y) picked = true;
  const home = order.home;

  if (carrying() === null) {
    if (picked) return; // done: parked under my shelf
    if (y < home.y - 1) move(0, 1);
    else if (x !== home.x) move(Math.sign(home.x - x), 0);
    else if (y < home.y) move(0, 1);
    else lift();
  } else if (!picked) {
    if (y < FAR && x !== station.x) move(0, 1);
    else if (x < station.x) move(1, 0);
    else move(0, -1);
  } else {
    if (x === station.x && y < FAR) move(0, 1);
    else if (x > home.x) move(-1, 0);
    else if (y > home.y) move(0, -1);
    else drop();
  }
}
