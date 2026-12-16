// decoy: "if the pixel next to me is empty, fly into it", from both sides: both neighbours of a hole set off for it and the second one flies into the first
const chain = plan().chain;

let t = 0;
let slot = pos().x - 2;

function empty(c, x, y) {
  return !neighbors().some((n) => x + n.dx === c.x && y + n.dy === c.y);
}

function step() {
  t += 1;
  const { x, y } = pos();
  let c = chain[slot];
  if (t > 8 && x === c.x && y === c.y) {
    // a pixel on either side with nobody in it: go and fill it
    if (slot + 1 < chain.length && empty(chain[slot + 1], x, y)) {
      slot += 1;
    } else if (slot - 1 >= 3 && empty(chain[slot - 1], x, y)) {
      slot -= 1;
    }
    c = chain[slot];
  }
  if (x === c.x && y === c.y) {
    light(c.r, c.g, c.b);
  } else {
    light(0, 0, 0);
    if (y !== c.y) {
      move(0, c.y > y ? 1 : -1);
    } else {
      move(c.x > x ? 1 : -1, 0);
    }
  }
}
