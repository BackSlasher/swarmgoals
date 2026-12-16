// decoy: Count off's reference as it was; this plan has no pixels, so plan().length is missing and every drone stops at tick 1
// Count off: reference solution.
// The drone with nobody on its left is number 0. Everyone else waits until
// the nearest drone on its left has a number, and takes one more. Pad gaps
// are at most one cell, so that drone is always within radio range 2.
// Number k is learnt on tick k + 1, so by tick plan().length everyone knows,
// and everyone leaves together: slide along the pad row, then fly forward.
// Leaving together is what keeps the slide safe.

let t = 0;
let rank = null;

function step() {
  t += 1;
  if (rank === null) {
    let left = null; // the nearest drone on my left
    for (const o of neighbors()) {
      if (o.dx < 0 && (left === null || o.dx > left.dx)) left = o;
    }
    if (left === null) {
      rank = 0;
    } else if ("n" in left.data) {
      rank = left.data.n + 1;
    }
  }
  if (rank !== null) broadcast("n", rank);
  if (t <= plan().length) return; // let the count reach the far end

  const me = plan()[rank];
  const { x, y } = pos();
  light(me.r, me.g, me.b);
  if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  } else if (y < me.y) {
    move(0, 1);
  }
}
