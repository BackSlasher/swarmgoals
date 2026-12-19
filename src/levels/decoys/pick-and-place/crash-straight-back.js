// decoy: the starter as it is: in under the stack, then out the way it came, carrying: every drone backs its shelf into the one behind it at tick 5
const order = plan().orders[id()];
const station = plan().station;
let picked = false;

function step() {
  const { x, y } = pos();
  if (x === station.x && y === station.y) picked = true;
  if (carrying() === null) {
    if (picked) return;
    if (y < order.home.y - 1) move(0, 1);
    else if (x !== order.home.x) move(Math.sign(order.home.x - x), 0);
    else if (y < order.home.y) move(0, 1);
    else lift();
  } else if (!picked) {
    if (y > 1) move(0, -1);
    else if (x < station.x) move(1, 0);
    else move(0, -1);
  }
}
