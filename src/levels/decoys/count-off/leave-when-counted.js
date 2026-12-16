// decoy: sets off as soon as it knows its number and slides into a neighbour still waiting on the pad for its own
let rank = null;

function step() {
  if (rank === null) {
    let left = null;
    for (const o of neighbors()) {
      if (o.dx < 0 && (left === null || o.dx > left.dx)) left = o;
    }
    if (left === null) {
      rank = 0;
    } else if (left.data.n !== undefined) {
      rank = left.data.n + 1;
    }
  }
  if (rank === null) return;
  broadcast("n", rank);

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
