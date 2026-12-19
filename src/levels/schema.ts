// Level file format (JSON under src/levels/act*/), its validation, and the
// resolved Level used by the UI and the verifier.
//
// A level file wraps the engine's LevelConfig (`config`) with the puzzle's
// presentation and verification data. In `config`:
// - `maxTicks` is the time limit, `vm` the CPU (instructions per tick) and
//   memory limits;
// - `plan` is the read-only data every drone reads with plan();
// - `api` lists the game built-ins the level's robots have (src/engine/api.ts);
//   Act 1 levels list theirs, so a built-in arrives where docs/levels-plan.md
//   section 1.4 says;
// - the grid is a horizontal plane: x grows to the right, y grows forward (away
//   from the viewer). Act 1 launch pads are row 0, the near edge. There is no
//   per-level view: the renderer draws every level with y upwards on screen.

import { LevelError, normalizeLevel, placeSpawns } from "../engine/level";
import { Xoshiro128ss } from "../engine/prng";
import { applyTestCase, TEST_CASE_FIELDS, type TestCase } from "../engine/testcase";
import type { LevelConfig } from "../engine/types";

export interface LevelMeta {
  /** Draft content awaiting designer review. */
  draft: boolean;
  note?: string;
}

/** The JSON file shape. */
export interface LevelFile {
  id: string;
  act: number;
  /** Position within the act (1-based). */
  order: number;
  title: string;
  /** Who ordered the show (flavour). */
  client: string;
  /** What the client wants; paragraphs separated by blank lines. */
  briefing: string;
  /** Plain statement of the win condition. */
  goal: string;
  /** API notes shown under the briefing. */
  hints?: string[];
  /**
   * How to proceed, gentlest first: what to watch for, then the idea, then
   * nearly the code. The Briefing shows the first and reveals the rest one at
   * a time on request.
   */
  nudges?: string[];
  /**
   * Visual theme id (src/ui/theme/), overriding the act's theme. Usually
   * omitted: each act names its theme in ACT_THEMES. Unknown ids fall back.
   */
  theme?: string;
  /**
   * How drones find their row of `config.plan`: "id" when plan()[id()] is each
   * drone's own row, i.e. row i belongs to drone i (both count from 0; the
   * Briefing's plan table then links rows to drones and shows their animals).
   * Omitted when rows aren't tied to drone ids.
   */
  planIndex?: "id";
  /**
   * True when the number of drones a solution uses can differ between
   * solutions (fleet size or placement is the player's choice), so the Drones
   * score means something. Omitted: every solution flies the same fleet, and
   * Results and the level list hide the Drones score (it is still computed).
   */
  scoreDrones?: boolean;
  /**
   * Scenery painted on the floor (presentation only): the renderers draw it
   * under the goal tiles and drones; the engine never sees it (no collisions,
   * not in sense(), neighbors() or plan()). Omitted: a plain floor.
   */
  decals?: Decal[];
  /** File name of the starter code (JavaScript) in src/levels/starter/. */
  starter: string;
  /** The fixed, named test cases; a solution must win every one. */
  tests: TestCase[];
  meta: LevelMeta;
  config: LevelConfig;
}

/**
 * A clock dial painted on the floor: a ring of `radius` cells round the cell
 * (x, y), a tick at each of the twelve hours (12 forward, at (x, y + radius);
 * 3 to the right), the numbers 1 to 12 just outside the ring (inside it where
 * the field ends first), and a hub at the centre. The whole ring must lie on
 * the field.
 */
export interface DialDecal {
  kind: "dial";
  x: number;
  y: number;
  radius: number;
}

/** Floor scenery (LevelFile.decals). */
export type Decal = DialDecal;

const DECAL_FIELDS: Record<Decal["kind"], readonly string[]> = { dial: ["kind", "x", "y", "radius"] };

/** Validate `decals` against the field size. Throws LevelError with the file name. */
export function validateDecals(v: unknown, width: number, height: number, file = "level"): Decal[] {
  if (!Array.isArray(v)) fail(file, 'decals must be an array of decals such as {"kind": "dial", "x": 8, "y": 8, "radius": 4}');
  for (const [i, d] of v.entries()) {
    const where = `decals[${i}]`;
    if (!d || typeof d !== "object" || Array.isArray(d)) fail(file, `${where} must be an object`);
    const o = d as Record<string, unknown>;
    const fields = DECAL_FIELDS[o.kind as Decal["kind"]];
    if (!fields) fail(file, `${where}.kind must be one of: ${Object.keys(DECAL_FIELDS).join(", ")}`);
    for (const k of Object.keys(o)) if (!fields.includes(k)) fail(file, `${where}: unknown field "${k}"`);
    const num = (k: string) => {
      if (typeof o[k] !== "number" || !Number.isFinite(o[k])) fail(file, `${where}.${k} must be a number`);
      return o[k] as number;
    };
    const [x, y, r] = [num("x"), num("y"), num("radius")];
    if (r < 1) fail(file, `${where}.radius must be at least 1`);
    if (x - r < 0 || y - r < 0 || x + r > width - 1 || y + r > height - 1) fail(file, `${where}: the dial (radius ${r} round (${x}, ${y})) must lie on the ${width} x ${height} field`);
  }
  return v as Decal[];
}

/** A level ready to play: the file plus its starter code. */
export interface Level extends LevelFile {
  starterCode: string;
}

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

function fail(file: string, msg: string): never {
  throw new LevelError(`${file}: ${msg}`);
}

function str(v: unknown, file: string, what: string): string {
  if (typeof v !== "string" || v.trim() === "") fail(file, `${what} must be a non-empty string`);
  return v;
}

/** Validate an untrusted parsed JSON value as a LevelFile. Throws LevelError with the file name. */
export function validateLevelFile(json: unknown, file = "level"): LevelFile {
  if (!json || typeof json !== "object" || Array.isArray(json)) fail(file, "must be a JSON object");
  const o = json as Record<string, unknown>;
  const id = str(o.id, file, "id");
  if (!ID_RE.test(id)) fail(file, `id "${id}" must be lower-case letters, digits and dashes`);
  if (!Number.isInteger(o.act) || (o.act as number) < 1) fail(file, "act must be a positive integer");
  if (!Number.isInteger(o.order) || (o.order as number) < 1) fail(file, "order must be a positive integer");
  str(o.title, file, "title");
  str(o.client, file, "client");
  str(o.briefing, file, "briefing");
  str(o.goal, file, "goal");
  if (o.hints !== undefined && (!Array.isArray(o.hints) || !o.hints.every((h) => typeof h === "string"))) fail(file, "hints must be an array of strings");
  if (o.nudges !== undefined && (!Array.isArray(o.nudges) || o.nudges.length === 0 || !o.nudges.every((h) => typeof h === "string" && h.trim() !== ""))) fail(file, "nudges must be a non-empty array of non-empty strings");
  if (o.theme !== undefined && (typeof o.theme !== "string" || !ID_RE.test(o.theme))) fail(file, "theme must be a theme id such as \"neon-night\"");
  const starter = str(o.starter, file, "starter");
  if (!/^[a-z0-9_]+\.js$/.test(starter)) fail(file, "starter must be a .js file name in src/levels/starter/");
  const tests = o.tests;
  if (!Array.isArray(tests) || tests.length === 0) fail(file, "tests must be a non-empty array of {name, label?, seed?, spawn?, boot?, droneCount?, goal?, plan?, failures?, pallets?, shelves?, orders?}");
  const names = new Set<string>();
  for (const [i, t] of (tests as unknown[]).entries()) {
    const where = `tests[${i}]`;
    if (!t || typeof t !== "object" || Array.isArray(t)) fail(file, `${where} must be an object`);
    const tc = t as Record<string, unknown>;
    for (const k of Object.keys(tc)) if (!(TEST_CASE_FIELDS as readonly string[]).includes(k)) fail(file, `${where}: unknown field "${k}"`);
    const name = str(tc.name, file, `${where}.name`);
    if (names.has(name)) fail(file, `test name "${name}" is used twice`);
    names.add(name);
    if (tc.label !== undefined) str(tc.label, file, `${where}.label`);
    if (tc.seed !== undefined && !(Number.isInteger(tc.seed) && (tc.seed as number) >= 0 && (tc.seed as number) <= 0xffffffff)) fail(file, `${where}.seed must be a uint32 integer`);
    if (tc.spawn !== undefined && (!tc.spawn || typeof tc.spawn !== "object")) fail(file, `${where}.spawn must be a spawn object`);
    if (tc.boot !== undefined && !Array.isArray(tc.boot)) fail(file, `${where}.boot must be an array of boot ticks, one per drone`);
    if (tc.droneCount !== undefined && !(Number.isInteger(tc.droneCount) && (tc.droneCount as number) >= 1)) fail(file, `${where}.droneCount must be a positive integer`);
    if (tc.goal !== undefined && (!tc.goal || typeof tc.goal !== "object" || Array.isArray(tc.goal))) fail(file, `${where}.goal must be a goal object`);
    if (tc.failures !== undefined && !Array.isArray(tc.failures)) fail(file, `${where}.failures must be an array of failures`);
    if (tc.pallets !== undefined && !Array.isArray(tc.pallets)) fail(file, `${where}.pallets must be an array of cells`);
    if (tc.shelves !== undefined && !Array.isArray(tc.shelves)) fail(file, `${where}.shelves must be an array of shelves`);
    if (tc.orders !== undefined && !Array.isArray(tc.orders)) fail(file, `${where}.orders must be an array of orders`);
  }
  const meta = o.meta as LevelMeta | undefined;
  if (!meta || typeof meta !== "object" || typeof meta.draft !== "boolean") fail(file, "meta.draft must be a boolean");
  const config = o.config as LevelConfig | undefined;
  if (!config || typeof config !== "object") fail(file, "config must be an object");
  if (!config.goal) fail(file, "config.goal is required for a puzzle level");
  try {
    normalizeLevel(config);
  } catch (e) {
    fail(file, (e as Error).message);
  }
  // Each test runs its own config (the level's, with the test's overrides): validate every one,
  // and place its spawn (random zones can be too small, fixed cells can collide or be off the map,
  // a test with its own drone count needs a spawn of that size).
  for (const t of tests as TestCase[]) {
    try {
      const run = applyTestCase(config, t);
      placeSpawns(normalizeLevel(run.level), Xoshiro128ss.fromSeed(run.seed)); // also validates the test's boot and failures
    } catch (e) {
      fail(file, `${t.name}: ${(e as Error).message}`);
    }
  }
  if (o.planIndex !== undefined) {
    if (o.planIndex !== "id") fail(file, 'planIndex must be "id" (or omitted)');
    for (const t of [null, ...(tests as TestCase[])]) {
      const run = t ? applyTestCase(config, t).level : config;
      if (!Array.isArray(run.plan) || run.plan.length !== run.droneCount) fail(file, `${t ? `${t.name}: ` : ""}planIndex "id" needs config.plan to be an array with one entry per drone`);
    }
  }
  if (o.decals !== undefined) validateDecals(o.decals, config.width, config.height, file);
  if (o.scoreDrones !== undefined && typeof o.scoreDrones !== "boolean") fail(file, "scoreDrones must be a boolean (or omitted)");
  return o as unknown as LevelFile;
}

/** Validate a level file and attach its starter code. */
export function resolveLevel(json: unknown, file: string, starters: Record<string, string>): Level {
  const f = validateLevelFile(json, file);
  const starterCode = starters[f.starter];
  if (starterCode === undefined) fail(file, `starter file ${f.starter} not found in src/levels/starter/`);
  return { ...f, starterCode };
}
