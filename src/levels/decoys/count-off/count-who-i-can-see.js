// decoy: Head count's rank; at radio range 2 nobody counts more than two drones on their left, so a crowd all think they are number 2
let rank = 0;
for (const n of neighbors()) {
  if (n.dx < 0) rank += 1;
}
const me = plan()[rank];

function step() {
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
