// decoy: Crossing paths' turns: drone k takes plan()[k] and leaves at tick k * GAP, without knowing where anyone stands, so it flies into a drone still waiting in the heap
const GAP = 20;
const target = plan()[id()];
let t = 0;

function step() {
  t += 1;
  if (t <= id() * GAP) return;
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
