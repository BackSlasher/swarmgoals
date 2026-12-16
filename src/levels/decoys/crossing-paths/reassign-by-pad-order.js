// decoy: ignores the binding assignment: picks a non-crossing pixel by pad position, so nobody takes turns, but each pixel then holds the wrong mascot
// The loophole Crossing paths had before pixels were assigned: give the k-th
// drone from the left the k-th pixel from the left, then every drone climbs
// its own column and slides into place at once. No crossings, no waiting.

let target = null;

// Is pixel a left of pixel b (or in the same column, nearer the pad)?
function before(a, b) {
  return a.x < b.x || (a.x === b.x && a.y < b.y);
}

function step() {
  const { x, y } = pos();
  if (target === null) {
    // my pad cell, counting from 0 (the pad starts at x = 2)
    const k = x - 2;
    for (const p of plan()) {
      if (plan().filter((q) => before(q, p)).length === k) target = p;
    }
  }
  if (y < target.y) {
    move(0, 1);
  } else if (x < target.x) {
    move(1, 0);
  } else if (x > target.x) {
    move(-1, 0);
  }
}
