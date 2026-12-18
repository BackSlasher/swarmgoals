// The show must go on
// Run it: the first photograph goes well, then a drone fails and the
// arch keeps its hole.
// The fix: close ranks. Every drone broadcasts the slot it owns, every
// tick. A drone in place that hears nobody owning the next slot takes it
// over, so a hole moves left until a spare steps up from the bays.

const chain = plan().chain;

let t = 0; // ticks since take-off
let slot = pos().x - 2; // the slot I own, counting from 0

function step() {
  t += 1;
  const { x, y } = pos();
  const inPlace = x === chain[slot].x && y === chain[slot].y;
  // TODO: if I'm in place and there is a next slot (slot + 1 < chain.length),
  // but no neighbour says it owns slot + 1, its owner has gone: slot += 1
  // TODO: tell the neighbours which slot I own, every tick: broadcast("slot", slot)
  const c = chain[slot];
  if (x === c.x && y === c.y) {
    light(c.r, c.g, c.b);
  } else {
    light(0, 0, 0);
    // up (or down) in my own column first, then one step across
    if (x !== c.x && y !== c.y) {
      move(0, c.y > y ? 1 : -1);
    } else if (x !== c.x) {
      move(c.x > x ? 1 : -1, 0);
    } else {
      move(0, c.y > y ? 1 : -1);
    }
  }
}
