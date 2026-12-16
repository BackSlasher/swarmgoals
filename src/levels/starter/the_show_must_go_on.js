// The show must go on
// plan().chain lists the show's slots, left to right: the three spare bays on
// the pad (x 2 to 4, black, so spares stay dark), then the eight pixels of the
// arch: {x, y, r, g, b}. Slots count from 0, and pad column 2 is slot 0, so
// you start in the slot of your own pad column.
//
// Some drones will fail during the show. A drone that fails vanishes: it
// stops broadcasting and is gone from neighbors().
//
// The plan: close ranks along the chain. Every tick, every drone broadcasts
// the slot it owns, a heartbeat. A drone that is in place and hears nobody
// owning the next slot knows that slot's owner has gone, and takes the slot
// over. The hole moves left one drone at a time until a spare steps up from
// the bays.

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
