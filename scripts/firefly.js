// Firefly sync: random blinking converges to synchronised blinking.
// JS twin of the mock "firefly" program (src/engine/mockprograms.ts).
//
// A phase counter wraps every PERIOD ticks and the drone flashes when it wraps.
// Seeing a neighbour's flash (sent last tick, so that neighbour's phase is now
// 1) makes a drone that is at most half a period behind jump to that phase.
// Drones that are ahead do nothing and get caught up with.

const PERIOD = 24;
const FLASH = [255, 220, 60]; // the LED while flashing
const IDLE = [20, 20, 50]; // the LED between flashes
let phase = 0;
let lit = 0;

function show() {
  if (lit > 0) {
    light(FLASH[0], FLASH[1], FLASH[2]);
    status("flash");
  } else {
    light(IDLE[0], IDLE[1], IDLE[2]);
    status("dark");
  }
}

function init() {
  phase = Math.floor(random() * PERIOD); // 0 to PERIOD - 1
  // The LED: show() in step(). Actions such as light() only work in step().
}

function step() {
  const saw = neighbors().some((o) => "flash" in o.data); // only a drone that flashed last tick sent it

  let p = phase + 1;
  if (saw) {
    // how far behind a drone that flashed last tick we are
    const f = (((1 - p) % PERIOD) + PERIOD) % PERIOD;
    if (f > 0 && f <= PERIOD / 2) p += f;
  }

  lit = Math.max(0, lit - 1);
  if (p >= PERIOD) {
    p -= PERIOD;
    lit = 2;
    broadcast("flash", true);
  }
  phase = p;
  show();
}
