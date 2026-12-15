// The drone API reference: one entry per function the player's Lua can call.
// Single source for the editor's hover tooltips and autocompletion, and later
// for the in-game manual. Keep it true to the engine (src/engine/world.ts) and
// the VM glue (native/swarm_lua.c); the defaults quoted here are the engine's
// (src/engine/level.ts), and a level may override the comm limits.

export interface ApiDoc {
  /** The name as typed in code ("math.random" for library entries). */
  name: string;
  /** Call signature, e.g. "move(dx, dy)". */
  signature: string;
  /** One-line description. */
  summary: string;
  /** What it returns, or "nothing". */
  returns: string;
  /** Extra facts: fields, limits, timing. */
  notes?: string[];
  /** Autocompletion: text inserted (defaults to `name`). */
  apply?: string;
}

export const API_DOCS: readonly ApiDoc[] = [
  {
    name: "id",
    signature: "id()",
    summary: "This drone's id. Every drone runs the same program; the id is what tells them apart.",
    returns: "integer, 1 .. number of drones (ids start at 1)",
    notes: [
      "Ids never change during a run.",
      "Each id has a fixed toy animal, shown on the drone: 1 is the duck, 2 the frog, 3 the cat, and so on. It is only decoration; in levels with assigned pixels the tile shows whose pixel it is.",
    ],
    apply: "id()",
  },
  {
    name: "pos",
    signature: "pos()",
    summary: "This drone's current cell.",
    returns: "x, y (two integers)",
    notes: [
      "Use it as `local x, y = pos()`.",
      "Drones fly on a flat grid: x grows to the right and y grows forward, away from the pad (up on screen). In Act 1 the launch pad is the near row, y = 0.",
      "The position changes only at the end of a tick, after every drone has run step().",
    ],
    apply: "pos()",
  },
  {
    name: "move",
    signature: "move(dx, dy)",
    summary: "Set this tick's move: one cell, applied at the end of the tick after every drone has run step(). Calling move() again in the same tick replaces it; it does not add a second move.",
    returns: "nothing",
    notes: [
      "dx and dy are integers, each clamped to -1, 0 or 1; only one may be non-zero (no diagonals).",
      "The last move() or stop() in a tick wins. A drone that calls neither stays put.",
      "Two drones moving into the same cell, swapping cells, moving into a drone that stays, or leaving the map is a crash, and ends the run.",
      "A Lua error in step() or running out of memory also ends the run, like a crash. Going over the instruction budget does not.",
    ],
    apply: "move(",
  },
  {
    name: "stop",
    signature: "stop()",
    summary: "Cancel this tick's move: the drone stays in its cell.",
    returns: "nothing",
    apply: "stop()",
  },
  {
    name: "neighbors",
    signature: "neighbors()",
    summary: "The other drones within comm range (Chebyshev distance), sorted by id.",
    returns: "a list of {id, dx, dy, dist, data}",
    notes: [
      "dx, dy: the neighbour's cell offset from this drone; dist = max(|dx|, |dy|).",
      "data: the neighbour's broadcasts from the previous tick, as {key = value}.",
      "Positions are those at the start of this tick.",
      "Fried drones are still listed for now (this will change).",
    ],
    apply: "neighbors()",
  },
  {
    name: "broadcast",
    signature: "broadcast(key, value)",
    summary: "Publish a value under a key. Neighbours read it next tick in neighbors()[i].data[key].",
    returns: "nothing",
    notes: [
      "Delivered next tick, never in the same tick.",
      "value: nil, a boolean, number, string or table of those.",
      "Default limits: key 1-32 characters, value at most 256 bytes as JSON, at most 16 keys per tick. Broadcasting a key again in the same tick replaces it.",
    ],
    apply: "broadcast(",
  },
  {
    name: "light",
    signature: "light(r, g, b)",
    summary: "Set the drone's LED colour. It stays until changed.",
    returns: "nothing",
    notes: ["Each channel is clamped to 0 .. 255. light(0, 0, 0) is off.", "Lit LEDs count towards the Energy score."],
    apply: "light(",
  },
  {
    name: "status",
    signature: "status(label)",
    summary: "Set a short label shown in the inspector and crash reports, e.g. status(\"heading out\").",
    returns: "nothing",
    notes: ["Kept until changed; at most 40 characters are shown. status() clears it."],
    apply: "status(",
  },
  {
    name: "log",
    signature: "log(...)",
    summary: "Write a line to this drone's log in the inspector. Arguments are converted with tostring and joined with tabs.",
    returns: "nothing",
    notes: ["print(...) is the same function.", "Lines are cut at 200 characters; the inspector keeps the last 64."],
    apply: "log(",
  },
  {
    name: "print",
    signature: "print(...)",
    summary: "Same as log(...): write a line to this drone's log in the inspector.",
    returns: "nothing",
    apply: "print(",
  },
  {
    name: "plan",
    signature: "plan()",
    summary: "The level's read-only flight plan, the same for every drone (levels that have one).",
    returns: "a read-only table; e.g. in First light plan()[id()] is {x, y, r, g, b}",
    notes: [
      "Writing into it raises \"plan() data is read-only\".",
      "Not defined in levels without a plan.",
      "Where pixels are assigned (as in Crossing paths), drone n's pixel plan()[n] counts only when drone n fills it.",
    ],
    apply: "plan()",
  },
  {
    name: "math.random",
    signature: "math.random([m [, n]])",
    summary: "Lua's random numbers, seeded per drone by the game, so every run of a test is identical.",
    returns: "a float in [0, 1), or an integer in [1, m] or [m, n]",
    notes: ["Each drone has its own generator. math.randomseed is disabled."],
    apply: "math.random(",
  },
];

const BY_NAME = new Map(API_DOCS.map((d) => [d.name, d]));

/** The doc for a name as written in code ("move", "math.random"), if any. */
export function apiDoc(name: string): ApiDoc | undefined {
  return BY_NAME.get(name);
}

/** Plain-text rendering (tests, titles). */
export function apiDocText(d: ApiDoc): string {
  return [d.signature, d.summary, `Returns: ${d.returns}`, ...(d.notes ?? [])].join("\n");
}

/** The API name at `offset` in a line of code and its extent, if the word there is one. */
export function apiNameAt(text: string, offset: number): { name: string; from: number; to: number } | null {
  const isWord = (c: string | undefined) => !!c && /[\w.]/.test(c);
  let from = offset;
  let to = offset;
  while (from > 0 && isWord(text[from - 1])) from--;
  while (to < text.length && isWord(text[to])) to++;
  const word = text.slice(from, to);
  if (word === "math.random") return { name: word, from, to };
  // the identifier segment under the cursor; field accesses (x.move) are not API calls
  let a = offset;
  let b = offset;
  while (a > from && /\w/.test(text[a - 1]!)) a--;
  while (b < to && /\w/.test(text[b]!)) b++;
  const ident = text.slice(a, b);
  if (a > 0 && (text[a - 1] === "." || text[a - 1] === ":")) return null;
  return ident && apiDoc(ident) && ident !== "math.random" ? { name: ident, from: a, to: b } : null;
}

