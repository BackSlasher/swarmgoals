// Out of the van
// This is the sunrise's code. It works in Test 1, where the drones stand in
// id order. Run the other tests: the drones cross on the pad and crash.
// The fix: take your pixel by where you stand, not by your id. The drone
// on the leftmost pad cell takes plan()[0], the next one plan()[1], ...

const me = plan()[id()]; // TODO: id() is a name, not a place on the pad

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
