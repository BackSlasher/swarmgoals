// Gather: scattered drones gather into one compact cluster without colliding.
// JS port of gather.lua (drone JS subset spike, docs/jsvm-spike.md): the same
// logic line for line, with 0-based ids and random() for math.random().
//
// Direction: every drone floods the smallest id it has heard of ("lead") and
// its hop count to it. A drone whose upstream neighbour (hop - 1) is more than
// one cell away moves towards it; next to it, it moves towards the mean
// position of all its neighbours, sometimes sliding sideways when blocked.
//
// Safety: two-phase cell reservation on alternating ticks.
//   odd tick  (propose): pick a free adjacent cell, broadcast("want", cell).
//   even tick (commit):  move there unless a neighbour with a lower id wanted
//                        the same cell (its broadcast arrives now).

const MAX_HOPS = 64;

let t = 0;       // own tick counter (every drone starts on the same tick)
let want = null; // {x, y} proposed this cycle
let lead = 0;
let hop = 0;

function sign(v) {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

function init() {
  lead = id();
  light(90, 90, 220);
}

function step() {
  t += 1;
  const [x, y] = pos();
  const me = id();
  const nb = neighbors();

  const occupied = (cx, cy) => {
    for (const o of nb) {
      if (x + o.dx === cx && y + o.dy === cy) return true;
    }
    return false;
  };

  // Leader election by min-id flooding.
  lead = me;
  hop = 0;
  for (const o of nb) {
    const ol = o.data.lead, oh = o.data.hop;
    if (ol !== undefined && oh !== undefined && oh + 1 <= MAX_HOPS) {
      if (ol < lead || (ol === lead && oh + 1 < hop)) {
        lead = ol;
        hop = oh + 1;
      }
    }
  }
  broadcast("lead", lead);
  broadcast("hop", hop);
  const k = Math.min(hop, 8);
  light(240 - k * 25, 80 + k * 15, 60 + k * 20);

  if (t % 2 === 1) {
    // propose
    want = null;
    if (nb.length === 0) {
      status("alone");
      return;
    }
    let up = null;
    for (const o of nb) { // sorted by id, so this picks the lowest id
      if (o.data.lead === lead && o.data.hop === hop - 1) {
        up = o;
        break;
      }
    }
    let sx = 0, sy = 0;
    if (up !== null && up.dist > 1) {
      sx = up.dx;
      sy = up.dy;
    } else {
      for (const o of nb) {
        sx += o.dx;
        sy += o.dy;
      }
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
    // Blocked? Sometimes slide sideways, but only towards a side where some
    // neighbour is, so we never cross the map edge.
    let allBlocked = options.length > 0;
    for (const d of options) {
      if (!occupied(x + d[0], y + d[1])) allBlocked = false;
    }
    if (allBlocked && random() < 0.25) {
      const side = random() < 0.5 ? 1 : -1;
      let sdx, sdy;
      if (options[0][0] !== 0) {
        sdx = 0;
        sdy = side;
      } else {
        sdx = side;
        sdy = 0;
      }
      for (const o of nb) {
        if (o.dx * sdx + o.dy * sdy > 0) {
          options.push([sdx, sdy]);
          break;
        }
      }
    }
    for (const d of options) {
      if (!occupied(x + d[0], y + d[1])) {
        want = { x: x + d[0], y: y + d[1] };
        broadcast("want", want);
        break;
      }
    }
    status(want ? "proposing" : "settled");
  } else {
    // commit
    const w = want;
    want = null;
    if (w === null) return;
    for (const o of nb) {
      const ow = o.data.want;
      if (o.id < me && ow !== undefined && ow !== null && ow.x === w.x && ow.y === w.y) {
        status("yielding");
        return;
      }
    }
    if (!occupied(w.x, w.y)) {
      move(w.x - x, w.y - y);
      status("moving");
    }
  }
}
