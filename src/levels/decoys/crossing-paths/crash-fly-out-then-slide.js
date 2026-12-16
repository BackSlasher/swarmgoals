// decoy: the First light solution (fly out, then slide) with no turn-taking: drones from the two ends meet in the middle
// This is the level's starter: it should crash, and the crash report names the drones.

function step() {
  const me = plan()[id()];
  const { x, y } = pos();
  if (y < me.y) {
    move(0, 1);
  } else if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  }
}
