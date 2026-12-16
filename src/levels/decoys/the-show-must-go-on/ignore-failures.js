// decoy: ignores the failures: every drone flies to its own slot and stays, so the hole stays and the second photograph never happens
const chain = plan().chain;
const me = chain[pos().x - 2];

function step() {
  const { x, y } = pos();
  if (x === me.x && y === me.y) {
    light(me.r, me.g, me.b);
  } else if (y !== me.y) {
    move(0, me.y > y ? 1 : -1);
  } else {
    move(me.x > x ? 1 : -1, 0);
  }
}
