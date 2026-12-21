// The drone API reference: one entry per function the player's code can call,
// plus the array methods and a summary of the language (the JS subset that
// src/jsvm compiles). Single source for the editor's hover tooltips and
// autocompletion and the Brief's reference section. Keep it true to the engine
// (src/engine/world.ts) and the JS VM (src/jsvm/builtins.ts, compile.ts); the
// defaults quoted here are the engine's (src/engine/level.ts), and a level may
// override the comm limits.

export interface ApiDoc {
  /** The name as typed in code ("Math.floor" for namespace members, "push" for methods). */
  name: string;
  /** Call signature, e.g. "move(dx, dy)". */
  signature: string;
  /** One-line description. */
  summary: string;
  /** What it returns, or "nothing" (`undefined`). */
  returns: string;
  /** Extra facts: fields, limits, timing, an example. */
  notes?: string[];
  /** Autocompletion: text inserted (defaults to `name`). */
  apply?: string;
  /** "method": called on a value (`ns.map(...)`); default: a global or namespace function. */
  kind?: "function" | "method";
}

/** The drone API: what makes a drone do things. */
export const DRONE_API: readonly ApiDoc[] = [
  {
    name: "id",
    signature: "id()",
    summary: "This drone's id. Every drone runs the same program; the id is what tells them apart.",
    returns: "a whole number from 0 to (number of drones - 1): ids start at 0",
    notes: [
      "Ids never change during a run.",
      "In levels with a plan, `plan()[id()]` is this drone's own row.",
      "In levels that assign pixels to drones, each id has a fixed toy animal (0 is the duck, 1 the frog, 2 the cat, and so on), shown on the drone and on the tile it should end up on.",
    ],
    apply: "id()",
  },
  {
    name: "pos",
    signature: "pos()",
    summary: "This drone's current cell.",
    returns: "{x, y}: two integers (it is also the array [x, y])",
    notes: [
      "Use it as `const { x, y } = pos()`, or read one coordinate with `pos().x`.",
      "It is read-only: to change a copy, write `const p = { ...pos() }` or `[...pos()]`.",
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
      "dx and dy are whole numbers (a fraction is an error), each clamped to -1, 0 or 1; only one may be non-zero (no diagonals).",
      "The last move() or stop() in a tick wins. A drone that calls neither stays put.",
      "Two drones moving into the same cell, swapping cells, moving into a drone that stays, or leaving the map is a crash, and ends the run.",
      "An error in step() or running out of memory also ends the run, like a crash. Going over the instruction budget does not.",
      "Only inside step().",
    ],
    apply: "move(",
  },
  {
    name: "stop",
    signature: "stop()",
    summary: "Cancel this tick's move: the drone stays in its cell.",
    returns: "nothing",
    notes: ["Only inside step()."],
    apply: "stop()",
  },
  {
    name: "neighbors",
    signature: "neighbors()",
    summary: "The other drones within comm range (Chebyshev distance), sorted by id.",
    returns: "an array of {id, dx, dy, dist, data}",
    notes: [
      "dx, dy: the neighbour's cell offset from this drone; dist = max(|dx|, |dy|).",
      "data: the neighbour's broadcasts from the previous tick, as an object {key: value}. It is read-only.",
      "A key the neighbour didn't broadcast is missing, and reading it is an error. Check with `\"count\" in n.data`, or read `n.data.count ?? null` (null if it wasn't sent).",
      "Positions are those at the start of this tick.",
      "Example: `for (const n of neighbors()) { if (n.dist === 1) ... }`",
      "Only live drones are listed. A drone that has failed is gone: it isn't in the list and says nothing more.",
      "Where drones carry shelves (from 2-2), each entry also has carrying: true if that drone carries one.",
    ],
    apply: "neighbors()",
  },
  {
    name: "sense",
    signature: "sense()",
    summary: "What is physically around this drone: walls, pallets, shelves, stations and the edge of the map within sensor range (2 cells, Chebyshev distance), its own cell included.",
    returns: "an array of {kind, dx, dy}; kind is \"wall\", \"pallet\", \"edge\", or where there are shelves, \"shelf\" (with its name) or \"station\"",
    notes: [
      "dx, dy: the thing's cell offset from this drone, so it is on cell (x + dx, y + dy). Free cells aren't listed.",
      "\"edge\" is a cell beyond the map: driving into it is a crash, like driving into a wall.",
      "A \"shelf\" entry is a shelf resting on the floor, and has its name: {kind: \"shelf\", dx, dy, name}. The one you are under is at dx 0, dy 0. Shelves being carried aren't listed (neighbors() says who carries one).",
      "Drones aren't in it: neighbors() lists them. It doesn't see through the plan either: it shows what is there now.",
      "Sorted by dy, then dx. The array is your own; its entries are read-only.",
      "Costs 1 instruction per entry.",
      "Example: `const blocked = (dx, dy) => sense().some((s) => s.dx === dx && s.dy === dy)`",
    ],
    apply: "sense()",
  },
  {
    name: "route",
    signature: "route(x, y, avoid)",
    summary: "The autopilot's path planner: which way to step to reach cell (x, y) by a shortest way, going round the walls and the cells you ask it to avoid.",
    returns: "an array of steps [dx, dy], best first; [] if you are already there or there is no way",
    notes: [
      "Each step is one cell (right [1, 0], left [-1, 0], forward [0, 1], back [0, -1]) and brings you one move closer. Equally short options come in a fixed order: nearest the target as the crow flies first, then right, left, forward, back.",
      "avoid (optional): the cells to keep out of, as {x, y} (a plan() entry or pos() will do) or [x, y]. Map cells, not offsets: for a neighbour n, `{x: me.x + n.dx, y: me.y + n.dy}`.",
      "Other drones are not avoided unless you list them: the planner knows the map, not the traffic. Walls are always avoided. Pallets and shelves aren't on the plan: sense them and list them too.",
      "The target and your own cell are never avoided. A target that is a wall has no way: [].",
      "A read, like neighbors(): it doesn't move the drone. Follow it with move(dx, dy).",
      "Costs 1 instruction per cell in avoid, and 1 per cell the search looks at (it searches out from the target and stops when it reaches you).",
      "Example: `const steps = route(p.x, p.y, []); if (steps.length > 0) move(steps[0][0], steps[0][1]);`",
    ],
    apply: "route(",
  },
  {
    name: "lift",
    signature: "lift()",
    summary: "Lift the shelf this drone is under. It is the drone's action for the tick, like a move: the drone stays put, and from the next tick it carries the shelf.",
    returns: "nothing",
    notes: [
      "Empty, a drone drives under shelves. Carrying one, it can't: driving into a cell with a resting shelf is a crash, like driving into a wall. So the way out is often not the way in.",
      "The last move(), stop(), lift() or drop() in a tick wins.",
      "An error (it ends the run) if there is no shelf in this cell, or if the drone already carries one.",
      "Only inside step().",
    ],
    apply: "lift()",
  },
  {
    name: "drop",
    signature: "drop()",
    summary: "Put down the shelf this drone carries, in its cell. It is the drone's action for the tick, like a move: the drone stays put.",
    returns: "nothing",
    notes: [
      "An order is done when its shelf has stood on the packing station and has then been dropped in its home cell.",
      "An error (it ends the run) if the drone carries nothing, or if it is on the packing station: a shelf can't be left there.",
      "Only inside step().",
    ],
    apply: "drop()",
  },
  {
    name: "carrying",
    signature: "carrying()",
    summary: "The name of the shelf this drone carries.",
    returns: "a string, such as \"A\", or null if it carries nothing",
    notes: ["Example: `if (carrying() === null) { /* fetch */ } else { /* deliver */ }`", "It changes at the end of the tick of a lift() or drop()."],
    apply: "carrying()",
  },
  {
    name: "broadcast",
    signature: "broadcast(key, value)",
    summary: "Publish a value under a key. Neighbours read it next tick in neighbors()[i].data[key].",
    returns: "nothing",
    notes: [
      "Delivered next tick, never in the same tick.",
      "key: a string. value: null, a boolean, number, string, or an array or object of those (no functions). NaN, Infinity and -Infinity are refused: JSON would send them as null.",
      "Default limits: key 1-32 characters, value at most 256 bytes as JSON, at most 16 keys per tick. Some levels have smaller radios: the last line of the Brief says so. Broadcasting a key again in the same tick replaces it.",
      "Only inside step().",
    ],
    apply: "broadcast(",
  },
  {
    name: "light",
    signature: "light(r, g, b)",
    summary: "Set the drone's LED colour. It stays until changed.",
    returns: "nothing",
    notes: ["Each channel is clamped to 0-255. light(0, 0, 0) is off.", "Lit LEDs count towards the Energy score.", "Only inside step()."],
    apply: "light(",
  },
  {
    name: "status",
    signature: "status(label)",
    summary: 'Set a short label shown in the inspector and crash reports, e.g. status("heading out").',
    returns: "nothing",
    notes: ["Kept until changed; at most 40 characters are shown. status() clears it.", "Only inside step()."],
    apply: "status(",
  },
  {
    name: "log",
    signature: "log(...values)",
    summary: "Write a line to this drone's log in the inspector. Values are joined with spaces; arrays and objects are written out, as [1, 2] and {x: 3}.",
    returns: "nothing",
    notes: ["Lines are cut at 200 characters; the inspector keeps the last 64.", "There is no console: log() is the drone's console.log.", "Works in top-level code too (it runs once per drone, before tick 1)."],
    apply: "log(",
  },
  {
    name: "plan",
    signature: "plan()",
    summary: "The level's read-only flight plan, the same for every drone (levels that have one).",
    returns: "read-only data; e.g. in First light, plan()[id()] is {x, y, r, g, b}",
    notes: [
      "Rows start at 0, like ids, so `plan()[id()]` is this drone's row: `const me = plan()[id()]`.",
      "Writing into it is an error; copy what you need into a new object or array to change it.",
      "Levels without a plan have none: there plan() returns nothing (undefined).",
      "Where pixels are assigned (as in Crossing paths), drone n's pixel plan()[n] counts only when drone n fills it.",
    ],
    apply: "plan()",
  },
  {
    name: "random",
    signature: "random()",
    summary: "A random number, seeded per drone by the game, so every run of a test repeats exactly. (Math.random() is not available.)",
    returns: "a number in [0, 1)",
    notes: ["Each drone has its own generator.", "A whole number from 0 to n - 1: `Math.floor(random() * n)`."],
    apply: "random()",
  },
];

/** The fields of each neighbors() entry, for completion and hover after `n.` (the text agrees
 *  with the neighbors() notes above). */
export const NEIGHBOR_FIELDS: readonly { name: string; doc: string }[] = [
  { name: "id", doc: "The neighbour's id: a whole number, starting at 0." },
  { name: "dx", doc: "The neighbour's column offset from this drone: -1 is one cell to the left. Positions are those at the start of this tick." },
  { name: "dy", doc: "The neighbour's row offset from this drone: 1 is one cell forward. Positions are those at the start of this tick." },
  { name: "dist", doc: "How far away it is: dist = max(|dx|, |dy|), so 1 means next to this drone (diagonals included)." },
  { name: "data", doc: "The neighbour's broadcasts from the previous tick, as an object {key: value}. It is read-only. A key the neighbour didn't broadcast is missing, and reading it is an error: read `n.data.count ?? null`." },
];

/** The neighbour field levels with shelves add (where the drones have carrying()). */
export const NEIGHBOR_CARRYING_FIELD = { name: "carrying", doc: "Whether the neighbour carries a shelf: true or false." } as const;

/** The fields of a sense() entry (editor completion and hover). */
export const SENSE_FIELDS: readonly { name: string; doc: string }[] = [
  { name: "kind", doc: 'What is there: "wall", "pallet" or "edge" (a cell beyond the map); where there are shelves, also "shelf" or "station".' },
  { name: "dx", doc: "Its column offset from this drone: -1 is one cell to the left." },
  { name: "dy", doc: "Its row offset from this drone: 1 is one cell forward." },
];

/** The field "shelf" entries of sense() add (levels with shelves). */
export const SENSE_NAME_FIELD = { name: "name", doc: 'The shelf\'s name, such as "A". Only "shelf" entries have one: check `s.kind === "shelf"` first.' } as const;

/** The fields of a pos() result. */
export const POS_FIELDS: readonly { name: string; doc: string }[] = [
  { name: "x", doc: "This drone's column: x grows to the right." },
  { name: "y", doc: "This drone's row: y grows forward, away from the pad (up on screen)." },
];

const helper = (name: string, signature: string, summary: string, returns: string, notes?: string[]): ApiDoc => ({ name, signature, summary, returns, notes, apply: `${name}(` });

/** Math, Object, Array and conversions: deterministic, the same on every machine. */
export const HELPER_API: readonly ApiDoc[] = [
  helper("Math.floor", "Math.floor(x)", "x rounded down to a whole number.", "a number", ["Math has floor, ceil, round, trunc, abs, sign, sqrt, min, max, hypot, pow, PI and E. They give exactly the same result on every machine."]),
  helper("Math.ceil", "Math.ceil(x)", "x rounded up to a whole number.", "a number"),
  helper("Math.round", "Math.round(x)", "x rounded to the nearest whole number (halves round up).", "a number"),
  helper("Math.trunc", "Math.trunc(x)", "x with its fraction dropped (towards 0).", "a number"),
  helper("Math.abs", "Math.abs(x)", "The absolute value of x.", "a number"),
  helper("Math.sign", "Math.sign(x)", "-1, 0 or 1: the sign of x.", "a number"),
  helper("Math.sqrt", "Math.sqrt(x)", "The square root of x.", "a number"),
  helper("Math.min", "Math.min(a, b, ...)", "The smallest of its arguments.", "a number", ["Takes numbers, not an array: for an array, spread it: `Math.min(...xs)`."]),
  helper("Math.max", "Math.max(a, b, ...)", "The largest of its arguments.", "a number", ["Takes numbers, not an array: for an array, spread it: `Math.max(...xs)`."]),
  helper("Math.hypot", "Math.hypot(a, b, ...)", "The length of the vector (a, b, ...): Math.hypot(dx, dy) is the straight-line distance.", "a number"),
  helper("Math.pow", "Math.pow(x, y)", "x to the power y, the same as `x ** y`.", "a number"),
  { name: "Math.PI", signature: "Math.PI", summary: "The constant π.", returns: "3.141592653589793" },
  { name: "Math.E", signature: "Math.E", summary: "The constant e.", returns: "2.718281828459045" },
  helper("Object.keys", "Object.keys(obj)", "The object's keys, in insertion order.", "an array of strings"),
  helper("Object.values", "Object.values(obj)", "The object's values, in key order.", "an array"),
  helper("Object.entries", "Object.entries(obj)", "The object's [key, value] pairs, in key order: `for (const [k, v] of Object.entries(obj))`.", "an array of [key, value] arrays"),
  helper("Array.isArray", "Array.isArray(v)", "Whether v is an array.", "true or false"),
  helper("String", "String(v)", "v as a string: String(42) is \"42\".", "a string"),
  helper("Number", "Number(v)", "v as a number: Number(\"42\") is 42.", "a number (NaN if it isn't one)"),
  helper("Number.isInteger", "Number.isInteger(v)", "Whether v is a whole number.", "true or false"),
  helper("Number.isFinite", "Number.isFinite(v)", "Whether v is a number other than Infinity, -Infinity or NaN.", "true or false"),
  helper("Number.isNaN", "Number.isNaN(v)", "Whether v is NaN (\"not a number\").", "true or false"),
  helper("parseInt", "parseInt(s, base?)", "The whole number at the start of string s: parseInt(\"42px\") is 42.", "a number (NaN if there is none)"),
  helper("parseFloat", "parseFloat(s)", "The number at the start of string s: parseFloat(\"1.5m\") is 1.5.", "a number (NaN if there is none)"),
  helper("same", "same(a, b)", "Whether a and b have the same contents: arrays element by element, objects key by key (in any order), all the way down. `===` only says whether they are the very same array or object.", "true or false", ["Example: `if (same(n.data.want, want))`.", "Numbers, strings and the rest compare like `===`; functions only equal themselves."]),
  helper("assert", "assert(cond, msg?)", "Your own check: if cond is falsy (as `if` sees it: false, 0, \"\", null, undefined, NaN), the run stops here with `assert failed: msg`, like any error in your code.", "nothing", ["Example: `assert(same(pos(), want) || moving, \"lost my berth\")`.", "msg can be any value; it is shown as `log()` shows it. Costs 1 instruction."]),
  helper("JSON.stringify", "JSON.stringify(v)", "v written out as JSON text.", "a string"),
  helper("JSON.parse", "JSON.parse(s)", "The value that JSON text s describes.", "a value"),
];

/** Everything callable by name, for hover and completion. */
export const API_DOCS: readonly ApiDoc[] = [...DRONE_API, ...HELPER_API];

/** The drone API a level's robots have (LevelConfig.api; omitted: all of it). The
 *  helpers are the language's and are always there. */
export function droneApiFor(api: readonly string[] | undefined): readonly ApiDoc[] {
  if (api === undefined) return DRONE_API;
  const have = new Set(api);
  return DRONE_API.filter((d) => have.has(d.name));
}

/** Everything callable by name in a level, for hover and completion. */
export function apiDocsFor(api: readonly string[] | undefined): readonly ApiDoc[] {
  return api === undefined ? API_DOCS : [...droneApiFor(api), ...HELPER_API];
}

/** LANGUAGE.rejected for a level: without random() it doesn't point at it. */
export function languageRejected(api: readonly string[] | undefined): readonly string[] {
  if (api === undefined || api.includes("random")) return LANGUAGE.rejected;
  return LANGUAGE.rejected.map((t) => t.replace(" (use `random`)", ""));
}

const method = (name: string, signature: string, summary: string, returns: string, notes?: string[]): ApiDoc => ({ name, signature, summary, returns, notes, apply: `${name}(`, kind: "method" });

/** What arrays have (strings have only `length` and `s[i]`). Offered after a dot. */
export const METHOD_DOCS: readonly ApiDoc[] = [
  { name: "length", signature: "arr.length", summary: "The number of elements (or characters, for a string).", returns: "a number", notes: ["`arr.length = n` shortens an array; it cannot grow one."], kind: "method" },
  method("push", "arr.push(x, ...)", "Add elements to the end.", "the new length"),
  method("pop", "arr.pop()", "Remove the last element.", "that element, or undefined if the array is empty", ["Write `arr.pop() ?? fallback` if it may be empty."]),
  method("includes", "arr.includes(x)", "Whether the array has an element === x.", "true or false"),
  method("indexOf", "arr.indexOf(x)", "The index of the first element === x.", "a number, or -1"),
  method("slice", "arr.slice(start, end)", "A copy of the elements from start up to (not including) end.", "a new array"),
  method("join", "arr.join(sep)", "The elements as one string, with sep between them (default \",\").", "a string"),
  method("map", "arr.map((x, i) => ...)", "A new array with the function's result for each element.", "a new array"),
  method("filter", "arr.filter((x, i) => ...)", "The elements for which the function returns something truthy.", "a new array"),
  method("find", "arr.find((x, i) => ...)", "The first element for which the function returns something truthy.", "that element, or undefined if there is none", ["Write `arr.find(...) ?? null` and check for null: using the undefined later is an error."]),
  method("findIndex", "arr.findIndex((x, i) => ...)", "The index of the first element for which the function returns something truthy.", "a number, or -1"),
  method("some", "arr.some((x, i) => ...)", "Whether the function returns something truthy for any element.", "true or false"),
  method("every", "arr.every((x, i) => ...)", "Whether the function returns something truthy for every element.", "true or false"),
  method("forEach", "arr.forEach((x, i) => ...)", "Call the function for each element.", "nothing"),
  method("reduce", "arr.reduce((acc, x) => ..., start)", "Fold the elements into one value.", "the final value"),
];

/** Namespaces whose members are listed in API_DOCS. */
export const NAMESPACES: ReadonlySet<string> = new Set(["Math", "Object", "Array"]);

/** The language in brief: what the drone JS subset accepts and rejects (src/jsvm/compile.ts). */
export const LANGUAGE = {
  intro: "Drone code is JavaScript: a strict, small part of it. Define `function step() { ... }`; every drone runs it once per tick. Top-level `let` and `const` variables are the drone's memory: they keep their values from tick to tick. Code outside the subset doesn't load, and the editor underlines it with the reason.",
  allowed: [
    "`let`, `const`, `function` declarations and arrow functions (`(a, b) => a + b`), closures",
    "`if`/`else`, `while`, `for (let i = 0; i < n; i++)`, `for (const x of arr)`, `break`, `continue`, `return`",
    "numbers, strings (also template literals in backquotes, with `${x}` inside), `true`, `false`, `null`, `undefined`, arrays `[1, 2]`, objects `{x: 3, y: 4}`",
    "destructuring: `const { x, y } = pos()`, `const [a, b] = pair`, with defaults: `const { r = 0 } = me`",
    "default parameter values `function f(a, b = 1)`, spread `[...xs]`, `{ ...o }`, rest `function f(...args)`",
    "`switch`, `do … while`",
    "`===`, `!==`, `<`, `<=`, `>`, `>=`, `&&`, `||`, `!`, `??`, `?.`, `a ? b : c`, `+ - * / % **`, `+=` and friends, `++`, `--`, `typeof`, `\"key\" in obj`",
    "Math (floor, ceil, round, trunc, abs, sign, sqrt, min, max, PI), Object.keys/values, Array.isArray, String(x), Number(x), JSON.stringify and JSON.parse, same(a, b), assert(cond, msg)",
    "array methods: length, push, pop, includes, indexOf, slice, join, map, filter, find, findIndex, some, every, forEach, reduce",
  ],
  rejected: [
    "`var` (use `let` or `const`), `==` and `!=` (use `===` and `!==`)",
    "`class`, `new`, `this`, `for … in`, `try`/`throw`, `async`/`await`, generators",
    "bitwise operators, `instanceof`, `delete`, regular expressions",
    "object methods `{ f() {} }` (write `f: () => ...`), getters and setters, computed keys",
    "browser and Node globals: `console` (use `log`), `Math.random` (use `random`), `Date`, `Map`, `Set`, `setTimeout`, `fetch`, `window`",
    "shadowing: declaring a name that is already visible from an enclosing scope (a top-level variable, a parameter, an outer loop's `i`), or a built-in's name (`pos`, `id`, `log`, `Math`, …). Pick a different name. Sibling scopes may reuse one: two functions can each have their own `x`",
  ],
  notes: [
    "Ids and plan() rows start at 0.",
    "Strings have only `.length` and `s[i]`.",
    "plan() data, neighbours' broadcasts and pos() are read-only.",
    "Top-level code runs once per drone, before tick 1: it can read (id(), pos(), plan() and the other reads) and log(), but actions (move, stop, light, status and the like) only work inside step().",
  ],
  /** Missing values: the strict reads of src/jsvm (docs/jsvm.md, "Missing values"). */
  missing: [
    "Reading something that isn't there is an error, not a silent `undefined`: a missing property (`n.x` when n has dx and dy), an index past the end (`xs[8]` when xs has 8 elements), or a negative one. The message names what is there.",
    "If a value may be missing, say so: `n.data.count ?? null` gives null when the key is missing, `\"count\" in n.data` checks for it, `o?.x` reads x only if o isn't null, and `typeof o.x` never fails.",
    "`let x;` needs a starting value: `let x = 0` or `let x = null`.",
    "A function called with too few arguments is an error, unless the missing parameters have defaults: `function f(a, b = 1)`.",
    "Using the result of a function that didn't return a value is an error (calling it on its own line is fine).",
    "Destructuring follows the same rules: `const [a, b] = xs` needs two elements, `const { r } = me` needs an r, unless you give a default: `const { r = 0 } = me`.",
    "Some array methods do give `undefined` when there is nothing to give: `find`, `pop` and `shift` on an empty array, and `at` past the end (`findIndex` and `indexOf` give -1). Add `?? null` and check for null; using the undefined later is an error.",
  ],
  /** Numbers and certain mistakes (docs/jsvm.md, "Numbers" and section 1). */
  numbers: [
    "Arithmetic (`- * / % **`, `++`, `+=` …) needs numbers: an array, a string, null or a boolean is an error, not a silent NaN. Convert on purpose with `Number(s)`.",
    "`+` adds two numbers, or joins text when one side is a string: `\"rank \" + r`.",
    "`<`, `<=`, `>`, `>=` compare two numbers or two strings.",
    "Math functions take numbers. For an array, spread it: `Math.max(...xs)`, not `Math.max(xs)` (when the code shows it's an array, that won't even load).",
    "`x === [1, -1]` and `p === {x: 1}` are always false: arrays and objects are compared by identity, not contents, so it won't load. Compare the parts (`n.dx === 1 && n.dy === -1`) or the contents: `same(x, [1, -1])`.",
    "`===` on two different arrays or objects with the same contents is an error (it would be a quiet false): use `same(a, b)`.",
    "NaN from real numbers (`0 / 0`) is allowed, but broadcast refuses NaN and Infinity.",
    "A `sort` comparator returns a number: `(a, b) => a - b`.",
  ],
} as const;

const BY_NAME = new Map(API_DOCS.map((d) => [d.name, d]));
const DRONE_NAMES: ReadonlySet<string> = new Set(DRONE_API.map((d) => d.name));
const METHOD_BY_NAME = new Map(METHOD_DOCS.map((d) => [d.name, d]));

/** The doc for a name as written in code ("move", "Math.floor"), if any. With `api` (a level's
 *  LevelConfig.api), a drone built-in the level lacks has none. */
export function apiDoc(name: string, api?: readonly string[]): ApiDoc | undefined {
  const d = BY_NAME.get(name);
  return d && api !== undefined && DRONE_NAMES.has(name) && !api.includes(name) ? undefined : d;
}

/** The doc for an array method or `length`, if any. */
export function methodDoc(name: string): ApiDoc | undefined {
  return METHOD_BY_NAME.get(name);
}

/** Plain-text rendering (tests, titles). */
export function apiDocText(d: ApiDoc): string {
  return [d.signature, d.summary, `Returns: ${d.returns}`, ...(d.notes ?? [])].join("\n");
}

/** The documented name at `offset` in a line of code and its extent: an API function
 *  (`move`), a namespace member (`Math.floor`, either half) or a method after a dot (`ns.map`).
 *  `doc` is the entry to show. Fields of the player's own objects (`me.x`) are not matched, nor
 *  drone built-ins missing from `api` (the level's LevelConfig.api). */
export function apiNameAt(text: string, offset: number, api?: readonly string[]): { name: string; from: number; to: number; doc: ApiDoc } | null {
  const isIdent = (c: string | undefined) => !!c && /[\w$]/.test(c);
  let a = offset;
  let b = offset;
  while (a > 0 && isIdent(text[a - 1])) a--;
  while (b < text.length && isIdent(text[b])) b++;
  const ident = text.slice(a, b);
  if (!ident) return null;
  // Math.floor with the cursor on "floor"
  const dotBefore = /\s*\.\s*$/.exec(text.slice(0, a));
  if (dotBefore) {
    const objEnd = a - dotBefore[0].length;
    let objStart = objEnd;
    while (objStart > 0 && isIdent(text[objStart - 1])) objStart--;
    const obj = text.slice(objStart, objEnd);
    if (NAMESPACES.has(obj) && !(objStart > 0 && text[objStart - 1] === ".")) {
      const d = apiDoc(`${obj}.${ident}`);
      return d ? { name: d.name, from: objStart, to: b, doc: d } : null;
    }
    const m = methodDoc(ident);
    // a method of a value: arr.push(, plan().length; not a field of the player's own (me.x)
    return m && (ident === "length" || /^\s*\(/.test(text.slice(b))) ? { name: m.name, from: a, to: b, doc: m } : null;
  }
  // Math.floor with the cursor on "Math"
  const dotAfter = /^\s*\.\s*([\w$]+)/.exec(text.slice(b));
  if (dotAfter) {
    const d = NAMESPACES.has(ident) ? apiDoc(`${ident}.${dotAfter[1]}`) : undefined;
    return d ? { name: d.name, from: a, to: b + dotAfter[0].length, doc: d } : null;
  }
  const d = apiDoc(ident, api);
  return d ? { name: ident, from: a, to: b, doc: d } : null;
}
