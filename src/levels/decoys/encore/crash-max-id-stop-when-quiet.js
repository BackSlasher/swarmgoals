// decoy: floods the largest id, but settles once it hasn't changed for two ticks; the news from a far end can take longer than that to arrive, so some drones count too few

const MAX = 12; // the dial has twelve hours, so at most twelve drones
const GAP = 22; // ticks between launches: longer than the longest flight
const TRAVEL_ROW = 3;
const home = pos();

const roster = [];
for (let i = 0; i < MAX; i++) roster.push(null);
roster[id()] = home.x + 16 * home.y;

let t = 0;
let top = id(); // the largest id I've heard of
let quiet = 0; // ticks since it last changed
let count = null;
let turn = null; // my place in the launch order, counting from 0
let target = null; // my pixel, or null: the face doesn't need me

// front row first, then left to right
const byRowThenX = (a, b) => b.y - a.y || a.x - b.x;

function step() {
  t += 1;

  // 1. Gossip
  for (const n of neighbors()) {
    const theirs = n.data.roster ?? null;
    if (theirs === null) continue;
    for (let i = 0; i < MAX; i++) {
      if (roster[i] === null) roster[i] = theirs[i];
    }
  }
  broadcast("roster", roster);
  // the count: flood the largest id, and settle once it stops changing
  let changed = false;
  for (const n of neighbors()) {
    if ((n.data.top ?? -1) > top) {
      top = n.data.top;
      changed = true;
    }
  }
  broadcast("top", top);
  quiet = changed ? 0 : quiet + 1;
  if (count === null && t > 1 && quiet >= 2) count = top + 1;
  if (t <= MAX) return;

  // 2. Count and match, once
  if (turn === null) {
    const drones = [];
    roster.forEach((c, i) => {
      if (c !== null) drones.push({ id: i, x: c % 16, y: Math.floor(c / 16) });
    });
    drones.sort(byRowThenX);
    turn = drones.findIndex((d) => d.id === id());
    const pixels = plan().faces[count].slice().sort(byRowThenX);
    if (turn < pixels.length) target = pixels[turn];
  }
  if (target === null) return; // not needed: stay dark

  // 3. Fly in turn
  if (t <= MAX + turn * GAP) return;
  const { x, y } = pos();
  if (x !== target.x) {
    if (y < TRAVEL_ROW) {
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
