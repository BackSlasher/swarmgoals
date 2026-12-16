// decoy: looks for a drone in the next slot's cell instead of listening for its heartbeat: at take-off every pixel is still empty, so drones move up into slots whose owners are on their way
const chain = plan().chain;

let t = 0;
let slot = pos().x - 2;

function step() {
  t += 1;
  const { x, y } = pos();
  let c = chain[slot];
  if (t > 2 && x === c.x && y === c.y && slot + 1 < chain.length) {
    const next = chain[slot + 1];
    const there = neighbors().some((n) => x + n.dx === next.x && y + n.dy === next.y);
    if (!there) {
      slot += 1;
      c = chain[slot];
    }
  }
  if (x === c.x && y === c.y) {
    light(c.r, c.g, c.b);
  } else {
    light(0, 0, 0);
    if (x !== c.x && y !== c.y) {
      move(0, c.y > y ? 1 : -1);
    } else if (x !== c.x) {
      move(c.x > x ? 1 : -1, 0);
    } else {
      move(0, c.y > y ? 1 : -1);
    }
  }
}
