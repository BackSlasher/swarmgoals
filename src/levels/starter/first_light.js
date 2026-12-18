// First light
// Every drone runs this same program. step() runs once per tick.
// plan()[id()] is this drone's pixel; pos() is where it is now.
//
// Run it: each drone flies forward to its pixel's row and stops there.
// The fix: once on its row, a drone moves left or right until x is me.x.

function step() {
  const me = plan()[id()];
  const { x, y } = pos();
  light(me.r, me.g, me.b);
  if (y < me.y) {
    move(0, 1); // fly one cell forward
  }
  // TODO: not every pixel is straight ahead of the pad.
}
