// decoy: takes each shelf to the station and back up to the far aisle, then stops there still carrying it: every order is picked, none is done (Test 1 runs out of time)
const order = plan().orders[id()];
const station = plan().station;
const GAP = 30;
let t = 0;
let picked = false;

function step() {
  t += 1;
  if (t <= id() * GAP) return;
  const { x, y } = pos();
  if (x === station.x && y === station.y) picked = true;
  const home = order.home;
  if (carrying() === null) {
    if (y < home.y - 1) move(0, 1);
    else if (x !== home.x) move(Math.sign(home.x - x), 0);
    else if (y < home.y) move(0, 1);
    else lift();
  } else if (!picked) {
    if (y < 6 && x !== station.x) move(0, 1);
    else if (x < station.x) move(1, 0);
    else move(0, -1);
  } else {
    if (x === station.x && y < 6) move(0, 1);
    else if (x > home.x) move(-1, 0);
    // home is one cell back, under the stack: it never goes
  }
}
