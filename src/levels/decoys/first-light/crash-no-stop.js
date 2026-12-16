// decoy: flies forward with no stop condition, so every drone leaves the far edge of the map
// The first thing many players try: full speed ahead.

function step() {
  const me = plan()[id()];
  light(me.r, me.g, me.b);
  move(0, 1);
}
