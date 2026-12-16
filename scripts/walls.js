// Walls: a swarm split in two by a wall gathers into one cluster through the gap.
// Built on gather.js (same leader flooding and two-phase reservation), plus:
//
// The map: plan() lists the field size and the walls (the Plan tab shows it).
// A move into a wall or off the field crashes the run, so every cell a drone
// considers is checked with blocked() first.
//
// Exploring: drones only hear neighbours within 3 cells, so the two halves
// can't hear each other at first. Each group gathers around its lead (the
// lowest id it can hear, flooded hop by hop). A lead that has stayed the lead
// for CALM ticks decides its group is alone and starts it exploring: the flag
// spreads through the group, and every member walks to the meeting point in
// the middle of the gap. Groups from both sides meet there, the lower lead
// takes over, and the swarm packs round that point and stops.
//
// The way through: a drone heading for a cell on the other side of the wall
// goes to the gap first, then straight across.
//
// Safety: two-phase cell reservation on alternating ticks.
//   odd tick  (propose): pick a free adjacent cell, broadcast("want", cell).
//   even tick (commit):  move there unless a neighbour with a lower id wanted
//                        the same cell (its broadcast arrives now).

const MAX_HOPS = 64;
const CALM = 20; // ticks a drone leads its group before it decides the group is alone

// The map, from plan(): width, height and the wall rectangles.
const { width, height, walls } = plan();

function blocked(cx, cy) {
  if (cx < 0 || cy < 0 || cx >= width || cy >= height) return true;
  for (const r of walls) {
    if (cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h) return true;
  }
  return false;
}

// The walls stand in one column of cells (x 14 to 15 here) with one gap: the
// rows left free in it (y 6 to 13). The meeting point is its middle.
const wallLeft = Math.min(...walls.map((r) => r.x));
const wallRight = Math.max(...walls.map((r) => r.x + r.w - 1));
const gapRows = [];
for (let row = 0; row < height; row++) {
  if (!blocked(wallLeft, row)) gapRows.push(row);
}
const gapTop = gapRows[0];
const gapBottom = gapRows[gapRows.length - 1];
const MEET = { x: wallLeft, y: gapRows[Math.floor(gapRows.length / 2)] };

let t = 0;       // own tick counter (every drone starts on the same tick)
let want = null; // {x, y} proposed this cycle
let lead = 0;
let hop = 0;
let calm = 0;    // ticks this drone has been its group's lead

function sign(v) {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

// -1 left of the wall, 1 right of it, 0 in the gap.
function side(cx) {
  return cx < wallLeft ? -1 : cx > wallRight ? 1 : 0;
}

// Where to head for, from (x, y), to reach (tx, ty): straight there, unless
// it is on the other side of the wall. Then into the gap first, then across.
function via(x, y, tx, ty) {
  const s = side(x);
  const ts = side(tx);
  if (s === ts || ts === 0) return { x: tx, y: ty };
  if (y >= gapTop && y <= gapBottom) return { x: ts < 0 ? wallLeft - 1 : wallRight + 1, y };
  return { x: s < 0 ? wallLeft - 1 : wallRight + 1, y: Math.min(Math.max(y, gapTop), gapBottom) };
}

function init() {
  lead = id();
  // Actions (light, move, broadcast, ...) only work in step(), which sets the LED every tick.
}

function step() {
  t += 1;
  const { x, y } = pos();
  const me = id();
  const nb = neighbors();

  // A cell we must not propose: a wall, off the field, or a neighbour's cell.
  const taken = (cx, cy) => {
    if (blocked(cx, cy)) return true;
    for (const o of nb) {
      if (x + o.dx === cx && y + o.dy === cy) return true;
    }
    return false;
  };

  // Leader election by min-id flooding.
  lead = me;
  hop = 0;
  for (const o of nb) {
    const oh = o.data.hop ?? MAX_HOPS; // nothing heard yet (the first tick): too far to follow
    if (oh + 1 <= MAX_HOPS) {
      const ol = o.data.lead; if (ol < lead || (ol === lead && oh + 1 < hop)) { // lead and hop are sent together
        lead = ol;
        hop = oh + 1;
      }
    }
  }
  broadcast("lead", lead);
  broadcast("hop", hop);

  // Upstream: the neighbour one hop closer to our lead.
  let up = null;
  for (const o of nb) { // sorted by id, so this picks the lowest id
    if ((o.data.lead ?? -1) === lead && o.data.hop === hop - 1) { // -1: nothing heard yet
      up = o;
      break;
    }
  }

  // Is our group alone? The lead decides (it has led for CALM ticks without
  // a lower id turning up); the rest of the group copies the flag from upstream.
  calm = lead === me ? calm + 1 : 0;
  const exploring = lead === me ? calm >= CALM : (up?.data.explore ?? false);
  broadcast("explore", exploring);
  const k = Math.min(hop, 8);
  if (exploring) light(255, 230 - k * 20, 80 + k * 15);
  else light(240 - k * 25, 80 + k * 15, 60 + k * 20);

  if (t % 2 === 1) {
    // propose
    want = null;
    // Which way:
    // - exploring: towards the meeting point, the whole group together;
    // - a follower too far from its upstream neighbour catches up with it;
    // - otherwise, close up: towards the mean position of the neighbours.
    let sx = 0, sy = 0;
    let chasing = false; // catching up: worth sliding round a block
    if (exploring) {
      const goal = via(x, y, MEET.x, MEET.y);
      sx = goal.x - x;
      sy = goal.y - y;
    } else if (up !== null && up.dist > 1) {
      const goal = via(x, y, x + up.dx, y + up.dy);
      sx = goal.x - x;
      sy = goal.y - y;
      chasing = true;
    } else {
      for (const o of nb) {
        sx += o.dx;
        sy += o.dy;
      }
      // Only when the mean is at least half a cell off, so a packed cluster comes to rest.
      if (Math.abs(sx) * 2 < nb.length) sx = 0;
      if (Math.abs(sy) * 2 < nb.length) sy = 0;
    }
    if (sx === 0 && sy === 0) {
      status(nb.length === 0 ? "alone" : "settled");
      return;
    }
    const ax = sign(sx), ay = sign(sy);
    const options = [];
    if (Math.abs(sx) >= Math.abs(sy)) {
      if (ax !== 0) options.push([ax, 0]);
      if (ay !== 0) options.push([0, ay]);
    } else {
      if (ay !== 0) options.push([0, ay]);
      if (ax !== 0) options.push([ax, 0]);
    }
    // Blocked while heading somewhere? Sometimes slide sideways (taken() keeps
    // us off walls and the edge).
    let allBlocked = true;
    for (const d of options) {
      if (!taken(x + d[0], y + d[1])) allBlocked = false;
    }
    if (chasing && allBlocked && random() < 0.25) {
      const s = random() < 0.5 ? 1 : -1;
      options.push(options[0][0] !== 0 ? [0, s] : [s, 0]);
    }
    // Exploring and blocked head-on (in line with the meeting point)? Step
    // aside where the cell past the blocker is free, to go round it.
    if (exploring && allBlocked && options.length === 1) {
      const [fx, fy] = options[0];
      for (const s of [1, -1]) {
        if (!taken(x + fx + fy * s, y + fy + fx * s)) options.push([fy * s, fx * s]);
      }
    }
    for (const d of options) {
      if (!taken(x + d[0], y + d[1])) {
        want = { x: x + d[0], y: y + d[1] };
        broadcast("want", want);
        break;
      }
    }
    status(want ? (exploring ? "exploring" : "proposing") : "settled");
  } else {
    // commit
    const w = want;
    want = null;
    if (w === null) return;
    for (const o of nb) {
      const ow = o.data.want ?? null; // only drones that proposed this cycle sent one
      if (o.id < me && ow !== null && ow.x === w.x && ow.y === w.y) {
        status("yielding");
        return;
      }
    }
    if (!taken(w.x, w.y)) {
      move(w.x - x, w.y - y);
      status("moving");
    }
  }
}
