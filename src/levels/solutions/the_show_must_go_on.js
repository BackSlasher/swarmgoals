// The show must go on: reference solution.
//
// Close ranks along a chain. plan().chain lists the three spare bays and then
// the eight pixels, left to right, and every drone owns one slot in it: at the
// start, the slot of its pad column. Every tick it broadcasts its slot number,
// a heartbeat. A drone that is in place and hears nobody claim the next slot
// knows that slot's owner has failed (or moved up), so it takes that slot
// itself. The hole travels left, one drone per tick, until a spare steps up
// from the bays. Only the drone just behind a hole ever moves into it, so no
// two drones want the same cell. Neighbouring chain cells are at most three
// cells apart, so the next slot's heartbeat is always within radio range.

const chain = plan().chain;

let t = 0;
let slot = pos().x - 2; // pad column 2 is chain slot 0

function step() {
  t += 1;
  const { x, y } = pos();
  let c = chain[slot];
  if (t > 2 && x === c.x && y === c.y && slot + 1 < chain.length) {
    const claimed = neighbors().some((n) => (n.data.slot ?? null) === slot + 1);
    if (!claimed) {
      slot += 1;
      c = chain[slot];
    }
  }
  broadcast("slot", slot);
  if (x === c.x && y === c.y) {
    light(c.r, c.g, c.b); // the bays are black: spares stay dark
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
