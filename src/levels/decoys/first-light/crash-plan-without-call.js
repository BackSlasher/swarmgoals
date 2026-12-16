// decoy: indexes plan instead of calling plan(), a runtime error that ends the run on tick 1
// plan is a function: plan[id()] is an error, plan()[id()] is the pixel.

function step() {
  const me = plan[id()];
  const { x, y } = pos();
  light(me.r, me.g, me.b);
  if (y < me.y) move(0, 1);
}
