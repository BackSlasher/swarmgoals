// decoy: the right two routes, but everyone at once: the drones queue down column 6 and the first one out of the station meets the next one coming in
const order = plan().orders[id()];
const station = plan().station;
let picked = false;

function step() {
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
    if (y < 6 && x !== station.x) move(0, 1);
    else if (x < station.x) move(1, 0);
    else move(0, -1);
  } else {
    if (x === station.x && y < 6) move(0, 1);
    else if (x > home.x) move(-1, 0);
    else if (y > home.y) move(0, -1);
    else drop();
  }
}
