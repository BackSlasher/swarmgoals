// First light
// Every drone runs this same program. step() runs once per tick.
//
// plan()[id()] is this drone's pixel: {x, y, r, g, b}
// pos() is where this drone is: {x, y}. y grows forward, away from the
// launch pad (y = 0).

function step() {
  const me = plan()[id()];
  const { x, y } = pos();
  light(me.r, me.g, me.b);
  if (y < me.y) {
    move(0, 1); // fly one cell forward
  }
  // TODO: not every pixel is straight ahead of the pad.
}
