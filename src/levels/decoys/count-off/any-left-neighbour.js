// decoy: takes the first number heard from any drone on the left, often the one two places away, so two drones share a number
let t = 0;
let rank = null;

function step() {
  t += 1;
  if (rank === null) {
    let seenLeft = false;
    for (const o of neighbors()) {
      if (o.dx < 0) {
        seenLeft = true;
        if (o.data.n !== undefined) {
          rank = o.data.n + 1;
          break;
        }
      }
    }
    if (!seenLeft) rank = 0;
  }
  if (rank !== null) broadcast("n", rank);
  if (t <= plan().length) return;

  const me = plan()[rank];
  const [x, y] = pos();
  light(me.r, me.g, me.b);
  if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  } else if (y < me.y) {
    move(0, 1);
  }
}
