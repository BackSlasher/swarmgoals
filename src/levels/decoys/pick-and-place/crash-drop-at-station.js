// decoy: reads "bring it to packing" as "leave it there": drop() on the station is an error, and the run ends
const order = plan().orders[id()];
const station = plan().station;
const GAP = 30;
let t = 0;

function step() {
  t += 1;
  if (t <= id() * GAP) return;
  const { x, y } = pos();
  const home = order.home;
  if (carrying() === null) {
    if (y < home.y - 1) move(0, 1);
    else if (x !== home.x) move(Math.sign(home.x - x), 0);
    else if (y < home.y) move(0, 1);
    else lift();
  } else if (x === station.x && y === station.y) drop();
  else if (y < 6 && x !== station.x) move(0, 1);
  else if (x < station.x) move(1, 0);
  else move(0, -1);
}
