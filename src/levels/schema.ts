// Level file format (JSON under src/levels/act*/), its validation, and the
// resolved Level used by the UI and the verifier.
//
// A level file wraps the engine's LevelConfig (`config`) with the puzzle's
// presentation and verification data. In `config`:
// - `maxTicks` is the time limit, `vm` the CPU (instructions per tick) and
//   memory limits;
// - `plan` is the read-only data every drone reads with plan();
// - `view: "side"` draws y as altitude (y = 0 at the bottom). The engine itself
//   never flips anything: pos() y grows upwards in side-view levels simply
//   because the launch pad is row 0 and the renderer draws row 0 at the bottom.

import { LevelError, normalizeLevel, placeSpawns } from "../engine/level";
import { Xoshiro128ss } from "../engine/prng";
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
  /** API notes and nudges shown under the briefing. */
  hints?: string[];
  /** File name of the starter code in src/levels/starter/. */
  starter: string;
  /** A solution must win on every one of these seeds. */
  testSeeds: number[];
  meta: LevelMeta;
  config: LevelConfig;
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
  const starter = str(o.starter, file, "starter");
  if (!/^[a-z0-9_]+\.lua$/.test(starter)) fail(file, "starter must be a .lua file name in src/levels/starter/");
  const seeds = o.testSeeds;
  if (!Array.isArray(seeds) || seeds.length === 0 || !seeds.every((s) => Number.isInteger(s) && s >= 0 && s <= 0xffffffff)) {
    fail(file, "testSeeds must be a non-empty array of uint32 integers");
  }
  if (new Set(seeds).size !== seeds.length) fail(file, "testSeeds must not repeat");
  const meta = o.meta as LevelMeta | undefined;
  if (!meta || typeof meta !== "object" || typeof meta.draft !== "boolean") fail(file, "meta.draft must be a boolean");
  const config = o.config as LevelConfig | undefined;
  if (!config || typeof config !== "object") fail(file, "config must be an object");
  if (!config.goal) fail(file, "config.goal is required for a puzzle level");
  try {
    const norm = normalizeLevel(config);
    // Spawns must work for every test seed (random zones can be too small, fixed cells can collide).
    for (const s of seeds as number[]) placeSpawns(norm, Xoshiro128ss.fromSeed(s >>> 0));
  } catch (e) {
    fail(file, (e as Error).message);
  }
  return o as unknown as LevelFile;
}

/** Validate a level file and attach its starter code. */
export function resolveLevel(json: unknown, file: string, starters: Record<string, string>): Level {
  const f = validateLevelFile(json, file);
  const starterCode = starters[f.starter];
  if (starterCode === undefined) fail(file, `starter file ${f.starter} not found in src/levels/starter/`);
  return { ...f, starterCode };
}
