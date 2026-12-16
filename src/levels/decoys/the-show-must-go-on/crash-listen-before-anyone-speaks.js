// decoy: the heartbeat without a grace period: on tick 1 nobody has been heard yet (broadcasts arrive a tick late), so every drone thinks the next slot is free and the whole line moves up at once
const chain = plan().chain;

let slot = pos().x - 2;

function step() {
  const { x, y } = pos();
  let c = chain[slot];
  if (x === c.x && y === c.y && slot + 1 < chain.length) {
    const claimed = neighbors().some((n) => (n.data.slot ?? null) === slot + 1);
    if (!claimed) {
      slot += 1;
      c = chain[slot];
    }
  }
  broadcast("slot", slot);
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
