// Demo drone programs written in TypeScript against the mock runtime. The Lua
// equivalents of gather and firefly live in scripts/.

import type { LuaValue } from "../vm/types";
import { MockBudgetExceeded, type MockGlobals, MockOutOfMemory, type MockApi, type MockProgram } from "./mockvm";

function num(v: LuaValue | undefined, fallback = 0): number {
  return typeof v === "number" ? v : fallback;
}

function cellOf(v: LuaValue | undefined): { x: number; y: number } | null {
  if (v && typeof v === "object" && !Array.isArray(v) && typeof v.x === "number" && typeof v.y === "number") return { x: v.x, y: v.y };
  return null;
}

/**
 * Gather: move towards the neighbours, without crashing, staying one cluster.
 *
 * Direction: every drone floods the smallest id it has heard of ("lead") and its
 * hop count to it. A drone whose upstream neighbour (hop - 1) is more than one
 * cell away moves towards it, so the swarm contracts along a tree towards the
 * leader instead of splitting into local clumps. Once next to its upstream
 * neighbour it moves towards the mean position of all neighbours, sliding
 * sideways now and then when that way is blocked, which packs the cluster.
 *
 * Safety: two-phase cell reservation on alternating ticks (every drone starts on
 * the same tick, so the parity of its own tick counter is global):
 *   odd tick  (propose): pick a free adjacent cell; broadcast("want", cell).
 *                        Nobody moves on odd ticks.
 *   even tick (commit):  move there unless a neighbour with a lower id wanted the
 *                        same cell (its broadcast arrives now).
 * Every target is empty when proposed and stays empty (no moves in between), and
 * exactly one proposer per cell commits, so there are no contests, swaps or
 * blocked moves. Any two drones that could want the same cell are within
 * distance 2 <= comm range, so they always see each other's proposals.
 */
export const GATHER_MAX_HOPS = 64;

export const gather: MockProgram = {
  init(api, g) {
    g.t = 0;
    g.want = null;
    g.lead = api.id();
    g.hop = 0;
    api.light(90, 90, 220);
  },
  step(api, g) {
    const t = num(g.t) + 1;
    g.t = t;
    const [x, y] = api.pos();
    const me = api.id();
    const nb = api.neighbors();
    const occupied = (cx: number, cy: number) => nb.some((o) => x + o.dx === cx && y + o.dy === cy);

    // Leader election by min-id flooding (one hop per tick).
    let lead = me;
    let hop = 0;
    for (const o of nb) {
      const ol = num(o.data.lead, Infinity);
      const oh = num(o.data.hop, Infinity) + 1;
      if (oh > GATHER_MAX_HOPS) continue; // stale route (leader gone): drop it
      if (ol < lead || (ol === lead && oh < hop)) {
        lead = ol;
        hop = oh;
      }
    }
    g.lead = lead;
    g.hop = hop;
    api.broadcast("lead", lead);
    api.broadcast("hop", hop);
    const k = Math.min(hop, 8);
    api.light(240 - k * 25, 80 + k * 15, 60 + k * 20);

    if (t % 2 === 1) {
      g.want = null;
      if (nb.length === 0) {
        api.status("alone");
        return;
      }
      // Upstream neighbour: lowest id among those one hop closer to the leader.
      let up = null as (typeof nb)[number] | null;
      for (const o of nb) {
        if (o.data.lead === lead && num(o.data.hop, -1) === hop - 1) {
          up = o;
          break;
        }
      }
      let sx = 0;
      let sy = 0;
      if (up && up.dist > 1) {
        sx = up.dx;
        sy = up.dy;
      } else {
        for (const o of nb) {
          sx += o.dx;
          sy += o.dy;
        }
      }
      const ax = Math.sign(sx);
      const ay = Math.sign(sy);
      const options: [number, number][] = [];
      if (Math.abs(sx) >= Math.abs(sy)) {
        if (ax) options.push([ax, 0]);
        if (ay) options.push([0, ay]);
      } else {
        if (ay) options.push([0, ay]);
        if (ax) options.push([ax, 0]);
      }
      // Blocked? Sometimes slide sideways so spikes and gaps can settle. Only
      // towards a side where some neighbour is: the map edge is never crossed
      // (there is no API for map size or obstacles yet).
      const first = options[0];
      if (first && options.every(([dx, dy]) => occupied(x + dx, y + dy)) && api.random() < 0.25) {
        const side = api.random() < 0.5 ? 1 : -1;
        const [sdx, sdy] = first[0] !== 0 ? [0, side] : [side, 0];
        if (nb.some((o) => o.dx * sdx + o.dy * sdy > 0)) options.push([sdx, sdy]);
      }
      for (const [dx, dy] of options) {
        if (!occupied(x + dx, y + dy)) {
          g.want = { x: x + dx, y: y + dy };
          api.broadcast("want", g.want);
          break;
        }
      }
      api.status(g.want ? "proposing" : "settled");
    } else {
      const w = cellOf(g.want);
      g.want = null;
      if (!w) return;
      const lost = nb.some((o) => {
        const ow = cellOf(o.data.want);
        return o.id < me && ow !== null && ow.x === w.x && ow.y === w.y;
      });
      if (lost) {
        api.status("yielding");
      } else if (!occupied(w.x, w.y)) {
        api.move(w.x - x, w.y - y);
        api.status("moving");
      }
    }
  },
};

export const FIREFLY_PERIOD = 24;

/**
 * Firefly sync: a phase counter wraps every FIREFLY_PERIOD ticks and the drone
 * flashes when it wraps. Seeing a neighbour's flash (sent last tick, so that
 * neighbour's phase is now 1) makes a drone that is at most half a period behind
 * jump to that phase (Mirollo-Strogatz style absorption, forward only). Drones
 * that are ahead do nothing and get caught up with. (Halving the gap instead of
 * jumping can lock into a travelling wave around a loop of drones.)
 */
export const firefly: MockProgram = {
  init(api, g) {
    g.phase = api.random(0, FIREFLY_PERIOD - 1);
    g.lit = 0;
    api.light(20, 20, 50);
    api.status("dark");
  },
  step(api, g) {
    const P = FIREFLY_PERIOD;
    const saw = api.neighbors().some((o) => o.data.flash === true);
    let p = num(g.phase) + 1;
    if (saw) {
      const f = (((1 - p) % P) + P) % P; // how far behind a drone that flashed last tick we are
      if (f > 0 && f <= P / 2) p += f;
    }
    let lit = Math.max(0, num(g.lit) - 1);
    if (p >= P) {
      p -= P;
      lit = 2;
      api.broadcast("flash", true);
    }
    g.phase = p;
    g.lit = lit;
    if (lit > 0) {
      api.light(255, 220, 60);
      api.status("flash");
    } else {
      api.light(20, 20, 50);
      api.status("dark");
    }
  },
};

/** Does nothing. Used to measure engine overhead. */
export const noop: MockProgram = { step() {} };

/** Random 4-way moves: crashes quickly. Shows the crash report. */
export const chaos: MockProgram = {
  step(api) {
    const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    if (api.random() < 0.3) {
      const [dx, dy] = dirs[api.random(0, 3)]!;
      api.move(dx, dy);
    }
    api.light(api.random(0, 255), api.random(0, 255), api.random(0, 255));
  },
};

/** Every drone tries a diagonal move: each step raises a HostError. */
export const diagonal: MockProgram = {
  step(api) {
    api.move(1, 1);
  },
};

/** Simulated runaway loop on every other drone (ids 1, 3, 5, ...) every third tick (budget events). */
export const busy: MockProgram = {
  init(_api, g) {
    g.t = 0;
  },
  step(api, g: MockGlobals) {
    g.t = num(g.t) + 1;
    api.light(200, 120, 40);
    if (api.id() % 2 === 1 && num(g.t) % 3 === 0) throw new MockBudgetExceeded();
  },
};

/** Simulated memory hog: drone id k dies at tick 5 * (k + 1). */
export const hog: MockProgram = {
  init(_api, g) {
    g.t = 0;
  },
  step(api, g) {
    g.t = num(g.t) + 1;
    api.light(200, 40, 200);
    if (num(g.t) >= 5 * (api.id() + 1)) throw new MockOutOfMemory();
  },
};

export const MOCK_PROGRAMS: Readonly<Record<string, MockProgram>> = { gather, firefly, noop, chaos, diagonal, busy, hog };

export type { MockApi };
