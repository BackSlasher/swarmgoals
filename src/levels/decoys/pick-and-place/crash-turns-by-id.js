// decoy: 1-2's answer as written: in turn, by the shortest route both ways; drone 0, carrying, backs into the shelf behind it at tick 5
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
    if (picked) return;
    if (y < home.y - 1) move(0, 1);
    else if (x !== home.x) move(Math.sign(home.x - x), 0);
    else if (y < home.y) move(0, 1);
    else lift();
  } else if (!picked) {
    // shortest: down to the front aisle, along it, into the station
    if (y > 1 && x !== station.x) move(0, -1);
    else if (x !== station.x) move(Math.sign(station.x - x), 0);
    else move(0, -1);
  } else {
    if (y < 1) move(0, 1);
    else if (x !== home.x) move(Math.sign(home.x - x), 0);
    else if (y < home.y) move(0, 1);
    else drop();
  }
}
