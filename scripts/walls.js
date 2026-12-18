// Walls: a swarm split in two by a wall gathers into one cluster through the gap.
// Built on gather.js (same leader flooding and two-phase reservation), plus:
//
// The map: plan() holds only the field's size. Where the walls are, nobody
// says: a drone looks with sense(), which lists the walls (and the edge of the
// field) within 2 cells. A move into a wall or off the field crashes the run,
// so every cell a drone considers is checked with solid() first.
//
// Exploring: drones only hear neighbours within 3 cells, so the two halves
// can't hear each other at first. Each group gathers around its lead (the
// lowest id it can hear, flooded hop by hop). A lead that has stayed the lead
// for CALM ticks decides its group is alone and starts it exploring: the flag
// spreads through the group, and every member heads for the middle of the
// field. Groups from both sides meet there, the lower lead takes over, and the
// swarm packs round that point and stops.
//
// The way through: a drone that runs into a wall follows it (towards the row
// it is heading for, turning back at the edge of the field) until sense()
// shows the wall has ended, then goes on through the gap.
//
// Safety: two-phase cell reservation on alternating ticks.
//   odd tick  (propose): pick a free adjacent cell, broadcast("want", cell).
//   even tick (commit):  move there unless a neighbour with a lower id wanted
//                        the same cell (its broadcast arrives now).

const MAX_HOPS = 64;
const CALM = 20; // ticks a drone leads its group before it decides the group is alone

// The field's size, from plan(); the meeting point is its middle.
const { width, height } = plan();
const MEET = { x: Math.floor(width / 2), y: Math.floor(height / 2) };

let t = 0;       // own tick counter (every drone starts on the same tick)
let want = null; // {x, y} proposed this cycle
let lead = 0;
let hop = 0;
let calm = 0;    // ticks this drone has been its group's lead
let follow = null; // following a wall: {wx, wy} the way into it, {sx, sy} the way along it

function sign(v) {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

// The ways to step from (x, y) towards (gx, gy), best first, given solid(dx, dy):
// straight there while no wall is in the way; against a wall, along it until it ends.
function ways(x, y, gx, gy, solid) {
  const sx = gx - x, sy = gy - y;
  if (follow !== null) {
    if (!solid(follow.wx, follow.wy)) {
      // the wall has ended: through the gap
      const through = [follow.wx, follow.wy];
      follow = null;
      return [through];
    }
    if (solid(follow.sx, follow.sy)) follow = { ...follow, sx: -follow.sx, sy: -follow.sy }; // the edge: turn back
    return [[follow.sx, follow.sy]];
  }
  const options = towards(sx, sy);
  if (options.length === 0 || options.some((d) => !solid(d[0], d[1]))) return options;
  // Every way there is a wall: follow it, towards the goal's row (or column) first.
  const [wx, wy] = options[0];
  follow = wx !== 0 ? { wx, wy, sx: 0, sy: sign(sy) || 1 } : { wx, wy, sx: sign(sx) || 1, sy: 0 };
  if (solid(follow.sx, follow.sy)) follow = { ...follow, sx: -follow.sx, sy: -follow.sy };
  return [[follow.sx, follow.sy]];
}

// One step along (dx, dy): the longer axis first, then the other.
function towards(dx, dy) {
  const ax = sign(dx), ay = sign(dy);
  const options = [];
  if (Math.abs(dx) >= Math.abs(dy)) {
    if (ax !== 0) options.push([ax, 0]);
    if (ay !== 0) options.push([0, ay]);
  } else {
    if (ay !== 0) options.push([0, ay]);
    if (ax !== 0) options.push([ax, 0]);
  }
  return options;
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
  const seen = sense(); // walls and the field's edge within 2 cells: [{kind, dx, dy}]

  // A wall or the edge of the field at (x + dx, y + dy)?
  const solid = (dx, dy) => seen.some((e) => e.dx === dx && e.dy === dy);
  // A cell we must not propose: solid, or a neighbour's cell.
  const taken = (cx, cy) => {
    if (solid(cx - x, cy - y)) return true;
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
    let options = [];
    let chasing = false; // catching up: worth sliding round a block
    if (exploring) {
      options = ways(x, y, MEET.x, MEET.y, solid);
    } else if (up !== null && up.dist > 1) {
      options = ways(x, y, x + up.dx, y + up.dy, solid);
      chasing = true;
    } else {
      follow = null;
      let mx = 0, my = 0;
      for (const o of nb) {
        mx += o.dx;
        my += o.dy;
      }
      // Only when the mean is at least half a cell off, so a packed cluster comes to rest.
      if (Math.abs(mx) * 2 < nb.length) mx = 0;
      if (Math.abs(my) * 2 < nb.length) my = 0;
      options = towards(mx, my);
    }
    if (options.length === 0) {
      status(nb.length === 0 ? "alone" : "settled");
      return;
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
    // Exploring and blocked head-on by a drone? Step aside where the cell
    // past the blocker is free, to go round it.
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
    status(want ? (follow !== null ? "along the wall" : exploring ? "exploring" : "proposing") : "settled");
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
