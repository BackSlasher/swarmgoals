// Carousel: square rings of drones circle round the middle, each ring turning
// the other way from its neighbours; now and then they all rest and reverse.
// A demo-mode showpiece (src/demo/scenes.ts), not a level.
//
// plan() gives the block: its corner and its side (a square full of drones).
// A drone's ring is how far it stands from the block's nearest edge, and going
// round keeps it on that ring. Going round a full ring is safe: every drone
// steps into the cell the drone ahead of it leaves on the same tick.
// Every drone keeps its own tick counter, so the rings turn and rest together.

const { left, bottom, side } = plan();
const TURN = 40; // ticks between reversals
const REST = 6; // ticks of rest before each reversal

let t = 0;
let ring = 0;
let lo = 0; // the ring's first and last row and column (block coordinates)
let hi = 0;
let hue = 0; // fixed per drone: the colour wheel goes round each ring

function tri(v) {
  const f = v - Math.floor(v);
  return f < 0.5 ? f * 2 : 2 - f * 2;
}

function paint(h, sat, val) {
  const h6 = ((((h % 360) + 360) % 360) / 60);
  const sector = Math.floor(h6);
  const f = h6 - sector;
  const dim = val * (1 - sat);
  const fall = val * (1 - sat * f);
  const rise = val * (1 - sat * (1 - f));
  const table = [
    [val, rise, dim],
    [fall, val, dim],
    [dim, val, rise],
    [dim, fall, val],
    [rise, dim, val],
    [val, dim, fall],
  ];
  const c = table[sector % 6];
  light(Math.round(c[0] * 255), Math.round(c[1] * 255), Math.round(c[2] * 255));
}

function init() {
  const here = pos();
  const bx = here.x - left;
  const by = here.y - bottom;
  ring = Math.min(bx, by, side - 1 - bx, side - 1 - by);
  lo = ring;
  hi = side - 1 - ring;
  // How far along the ring (clockwise from its first corner) this drone starts.
  const span = hi - lo;
  let along = 0;
  if (by === lo) along = bx - lo;
  else if (bx === hi) along = span + (by - lo);
  else if (by === hi) along = 2 * span + (hi - bx);
  else along = 3 * span + (hi - by);
  hue = (360 * along) / (4 * span) + ring * 30;
}

// The next cell round the ring: one way (dir 1) or the other (dir -1).
function ahead(bx, by, dir) {
  if (dir === 1) {
    if (by === lo && bx < hi) return [1, 0];
    if (bx === hi && by < hi) return [0, 1];
    if (by === hi && bx > lo) return [-1, 0];
    return [0, -1];
  }
  if (bx === lo && by < hi) return [0, 1];
  if (by === hi && bx < hi) return [1, 0];
  if (bx === hi && by > lo) return [0, -1];
  return [-1, 0];
}

function step() {
  t += 1;
  const phase = t % TURN;
  const resting = phase >= TURN - REST;
  const dir = (Math.floor(t / TURN) + ring) % 2 === 0 ? 1 : -1;
  if (!resting) {
    const here = pos();
    const d = ahead(here.x - left, here.y - bottom, dir);
    move(d[0], d[1]);
  }
  paint(hue + t * 2, resting ? 0.35 : 0.85, resting ? 1 : 0.8 + 0.2 * tri(t / 8 + ring / 4));
  status(resting ? "resting" : dir === 1 ? "clockwise" : "anticlockwise");
}
