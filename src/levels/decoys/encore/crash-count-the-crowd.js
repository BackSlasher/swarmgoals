// decoy: Head count's rank (count the drones on my left): in a heap at radio range 3, different drones see different crowds and two of them pick the same pixel
const target = (() => {
  let rank = 0;
  for (const n of neighbors()) {
    if (n.dx < 0) rank += 1;
  }
  return plan()[rank];
})();

function step() {
  const { x, y } = pos();
  if (x !== target.x) {
    if (y < 3) {
      move(0, 1);
    } else {
      move(x < target.x ? 1 : -1, 0);
    }
  } else if (y < target.y) {
    move(0, 1);
  } else {
    light(target.r, target.g, target.b);
  }
}
