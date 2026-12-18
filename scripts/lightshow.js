// Light show: a block of drones that never moves paints with its lights.
// A demo-mode showpiece (src/demo/scenes.ts), not a level.
//
// plan() gives the picture (rows of 0 and 1; row 0 is the block's bottom row)
// and where the block starts. Every drone keeps its own tick counter, and they
// all start on the same tick, so the whole block stays in step without a word.
// Each cycle: rainbow rings ripple out from the middle, then the picture sweeps
// in from one corner and glows.

const { picture, left, bottom, cols, rows } = plan();
const CYCLE = 240; // ticks per cycle
const RIPPLE = 120; // ticks of rings at the start of each cycle

let t = 0;
let col = 0;
let row = 0;
let lit = false; // this drone's pixel is part of the picture
let dist = 0; // cells from the block's middle

// A triangle wave: 0 at whole numbers, 1 halfway between.
function tri(v) {
  const f = v - Math.floor(v);
  return f < 0.5 ? f * 2 : 2 - f * 2;
}

// light() from a hue (degrees), saturation and brightness (0 to 1).
function paint(hue, sat, val) {
  const h6 = ((((hue % 360) + 360) % 360) / 60);
  const sector = Math.floor(h6);
  const f = h6 - sector;
  const lo = val * (1 - sat);
  const fall = val * (1 - sat * f);
  const rise = val * (1 - sat * (1 - f));
  const table = [
    [val, rise, lo],
    [fall, val, lo],
    [lo, val, rise],
    [lo, fall, val],
    [rise, lo, val],
    [val, lo, fall],
  ];
  const c = table[sector % 6];
  light(Math.round(c[0] * 255), Math.round(c[1] * 255), Math.round(c[2] * 255));
}

function init() {
  const here = pos();
  col = here.x - left;
  row = here.y - bottom;
  lit = (picture[row]?.[col] ?? 0) === 1;
  dist = Math.hypot(col - (cols - 1) / 2, row - (rows - 1) / 2);
  // The LED: paint() in step(). Actions such as light() only work in step().
}

function step() {
  t += 1;
  const k = t % CYCLE;
  // The picture sweeps in diagonally from the top left corner, a cell every two ticks.
  const reached = col + (rows - 1 - row) <= (k - RIPPLE) / 2;
  if (k >= RIPPLE && reached) {
    if (lit) paint(40 - col * 5 + 20 * tri(k / 40), 0.7 - 0.25 * tri(k / 12 + col / 10), 1);
    else paint(250 + 30 * tri(k / 50 + (col + row) / 12), 0.8, 0.3 + 0.2 * tri(k / 30 + (col - row) / 9));
  } else {
    paint(dist * 40 - t * 9, 1, 0.75 + 0.25 * tri(dist / 3 - t / 20));
  }
  status(lit ? "picture" : "backdrop");
}
