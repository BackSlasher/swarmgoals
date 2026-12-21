// Per-level progress: solved flag, best scores (each metric kept
// independently), and the player's last code (through CodeStore). Storage is
// a JsonStore (src/storage.ts), localStorage by default; a missing or broken
// store degrades to "nothing saved" and never throws.

import { Fnv1a, hex32 } from "../engine/hash";
import { bestOf, SCORE_KEYS, type Scores } from "../engine/scoring";
import { appStore, type JsonStore, MemoryStore } from "../storage";
import { CodeStore } from "../ui/codeStore";
import { NUDGES_KEY } from "../ui/levelpanel";
import type { VerifyReport } from "../verify/verify";

export const PROGRESS_KEY = "swarmgoals.progress.v1";

export interface LevelProgress {
  solved: boolean;
  best: Scores | null;
  /** Number of submissions (passing or not). */
  attempts: number;
}

export type ProgressMap = Record<string, LevelProgress>;

function isScores(v: unknown): v is Scores {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return ["codeSize", "ticks", "drones", "energy"].every((k) => typeof o[k] === "number" && Number.isFinite(o[k]));
}

export class ProgressStore {
  private readonly store: JsonStore;
  private readonly code: CodeStore;

  /** null: nothing persists (an in-memory store). */
  constructor(store?: JsonStore | null) {
    this.store = store === undefined ? appStore() : (store ?? new MemoryStore());
    this.code = new CodeStore(this.store);
  }

  all(): ProgressMap {
    const raw = this.store.get(PROGRESS_KEY);
    const out: ProgressMap = {};
    if (!raw || typeof raw !== "object") return out;
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!v || typeof v !== "object") continue;
      const p = v as Record<string, unknown>;
      out[id] = {
        solved: p.solved === true,
        best: isScores(p.best) ? p.best : null,
        attempts: typeof p.attempts === "number" ? p.attempts : 0,
      };
    }
    return out;
  }

  get(levelId: string): LevelProgress {
    return this.all()[levelId] ?? { solved: false, best: null, attempts: 0 };
  }

  /** Record a submission. Returns the updated progress and which of `keys`
   *  (the scores the level shows; default all) improved. Every score is kept. */
  record(levelId: string, report: VerifyReport, keys: readonly (keyof Scores)[] = SCORE_KEYS): { progress: LevelProgress; improved: (keyof Scores)[] } {
    const map = this.all();
    const prev = map[levelId] ?? { solved: false, best: null, attempts: 0 };
    const improved: (keyof Scores)[] = [];
    let best = prev.best;
    if (report.passed && report.scores) {
      const s = report.scores;
      for (const k of keys) if (!prev.best || s[k] < prev.best[k]) improved.push(k);
      best = bestOf(prev.best, s);
    }
    const progress: LevelProgress = { solved: prev.solved || report.passed, best, attempts: prev.attempts + 1 };
    map[levelId] = progress;
    this.store.set(PROGRESS_KEY, map);
    return { progress, improved };
  }

  loadCode(levelId: string): string | null {
    return this.code.loadCode(levelId);
  }

  saveCode(levelId: string, code: string): void {
    this.code.saveCode(levelId, code);
  }

  clearCode(levelId: string): void {
    this.code.clearCode(levelId);
  }
}

export const MIGRATIONS_KEY = "swarmgoals.migrations.v1";

/**
 * Level ids that changed meaning. The Dibs split (2026-12-18): the level saved
 * as "dibs" before it is today's Right of way (same map, same tests), and the
 * new Dibs is a different puzzle. So what a player saved under "dibs" (solved
 * flag and scores, code, breakpoints, revealed nudges) moves to
 * "right-of-way", where it still fits, and the new Dibs starts fresh: no
 * "solved" tick for a level they haven't played, and no revealed nudges that
 * would spoil it. Each step runs once per browser.
 * Dibs became Merge (2026-12-19) with no rename: same id, map and tests, and
 * a reservation saved there still passes, so nothing moves.
 * The Encore split (2026-12-19): the level saved as "encore" before it is
 * today's Musical chairs (same clock face, heap and tests), and the new
 * Encore (count the swarm by gossip) is a different puzzle. So what was saved
 * under "encore" moves to "musical-chairs", where that code still passes, and
 * the new Encore starts fresh.
 * Steps are done in order and each is recorded by name, so a browser that has
 * already run a step never runs it again.
 */
const RENAMES: readonly { step: string; from: string; to: string }[] = [
  { step: "dibs-split-2026-12-18", from: "dibs", to: "right-of-way" },
  { step: "encore-split-2026-12-19", from: "encore", to: "musical-chairs" },
];

export function migrateSavedLevels(store: JsonStore = appStore()): void {
  const raw = store.get(MIGRATIONS_KEY);
  const done = Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string") : [];
  let changed = false;
  for (const { step, from, to } of RENAMES) {
    if (done.includes(step)) continue;
    for (const key of [PROGRESS_KEY, NUDGES_KEY]) {
      const map = store.get(key);
      if (!map || typeof map !== "object" || Array.isArray(map)) continue;
      const m = { ...(map as Record<string, unknown>) };
      if (!(from in m)) continue;
      if (!(to in m)) m[to] = m[from];
      delete m[from];
      store.set(key, m);
    }
    for (const kind of ["code", "breakpoints"]) {
      const v = store.get(`swarmgoals:${kind}:${from}`);
      if (v === null) continue;
      if (store.get(`swarmgoals:${kind}:${to}`) === null) store.set(`swarmgoals:${kind}:${to}`, v);
      store.remove(`swarmgoals:${kind}:${from}`);
    }
    done.push(step);
    changed = true;
  }
  if (changed) store.set(MIGRATIONS_KEY, done);
  dropStaleStarters(store);
}

/** A starter's fingerprint: its length and FNV-1a hash, line endings and trailing space ignored. */
export function starterFingerprint(code: string): string {
  const t = code.replace(/\r\n?/g, "\n").trimEnd();
  return `${t.length}:${hex32(new Fnv1a().string(t).digest())}`;
}

/**
 * Starters a level has since replaced, by level id. Running a level saves the
 * code as it is, so a player who ran the starter without changing it has it
 * saved, and would keep seeing the old one. Saved code that is exactly an old
 * starter (fingerprints, not the texts, so the bundle stays small) is dropped,
 * with its breakpoints, and the level shows today's starter. Anything the
 * player changed, even one character, is kept. Checked on every start, so it
 * also catches an old starter saved later by a tab still open on an old build.
 * - musical-chairs (2026-12-21, route() arrived): the starter of 2026-12-19,
 *   which flew straight at the pixel with a TODO to write the search; and the
 *   old Encore's starters (2026-12-16 and 2026-12-18), which the Encore split
 *   moved here.
 */
const STALE_STARTERS: Readonly<Record<string, readonly string[]>> = {
  "musical-chairs": ["2577:3c0a44b0", "1604:9fd1a8bf", "1938:49c00f71"],
};

export function dropStaleStarters(store: JsonStore = appStore()): void {
  for (const [level, stale] of Object.entries(STALE_STARTERS)) {
    const code = store.get(`swarmgoals:code:${level}`);
    if (typeof code !== "string" || !stale.includes(starterFingerprint(code))) continue;
    store.remove(`swarmgoals:code:${level}`);
    store.remove(`swarmgoals:breakpoints:${level}`);
  }
}
