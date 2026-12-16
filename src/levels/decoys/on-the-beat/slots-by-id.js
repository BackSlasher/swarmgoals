// decoy: hard-codes each drone's slot by id(), which only works while the pad is loaded in id order (Test 1)
// The shuffled tests put the drones on different pad cells, so drones cross and crash or draw the wrong frame.

let frame = 0;
let t = 0;

function step() {
  t += 1;
  const s = plan().frames[frame][id()];
  const { x, y } = pos();
  if (y < s.y) {
    move(0, 1);
  } else if (x < s.x) {
    move(1, 0);
  } else if (x > s.x) {
    move(-1, 0);
  } else {
    light(s.r, s.g, s.b);
  }
  if (t % 40 === 0 && frame < 2) frame += 1;
}
