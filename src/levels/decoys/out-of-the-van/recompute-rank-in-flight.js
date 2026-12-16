// decoy: re-reads plan()[x - 3] every tick instead of once on the pad, so a drone that slides retargets mid-flight
function step() {
  const { x, y } = pos();
  const me = plan()[x - 3] ?? null; // null: off the end of the plan
  if (me === null) return;
  light(me.r, me.g, me.b);
  if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  } else if (y < me.y) {
    move(0, 1);
  }
}
