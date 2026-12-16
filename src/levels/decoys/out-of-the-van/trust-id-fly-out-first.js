// decoy: 1-1's route (forward, then sideways) with plan()[id()]; on shuffled pads drones cross in the air and collide
function step() {
  const me = plan()[id()];
  const { x, y } = pos();
  light(me.r, me.g, me.b);
  if (y < me.y) {
    move(0, 1);
  } else if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  }
}
