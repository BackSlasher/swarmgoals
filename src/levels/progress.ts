// Per-level progress in localStorage: solved flag, best scores (each metric
// kept independently), and the player's last code. Storage is injected so it
// can be tested without a DOM; a missing or broken store degrades to "nothing
// saved" and never throws.

import { bestOf, type Scores } from "../engine/scoring";
import type { VerifyReport } from "../verify/verify";

export const PROGRESS_KEY = "swarmgoals.progress.v1";
const CODE_PREFIX = "swarmgoals.code.v1.";

export interface LevelProgress {
  solved: boolean;
  best: Scores | null;
  /** Number of submissions (passing or not). */
  attempts: number;
}

export type ProgressMap = Record<string, LevelProgress>;

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStore(): KeyValueStore | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null; // e.g. storage disabled
  }
}

function isScores(v: unknown): v is Scores {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return ["codeSize", "ticks", "drones", "energy"].every((k) => typeof o[k] === "number" && Number.isFinite(o[k]));
}

export class ProgressStore {
  private readonly store: KeyValueStore | null;

  constructor(store?: KeyValueStore | null) {
    this.store = store === undefined ? defaultStore() : store;
  }

  all(): ProgressMap {
    if (!this.store) return {};
    let raw: unknown;
    try {
      raw = JSON.parse(this.store.getItem(PROGRESS_KEY) ?? "{}");
    } catch {
      return {};
    }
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

  /** Record a submission. Returns the updated progress and which metrics improved. */
  record(levelId: string, report: VerifyReport): { progress: LevelProgress; improved: (keyof Scores)[] } {
    const map = this.all();
    const prev = map[levelId] ?? { solved: false, best: null, attempts: 0 };
    const improved: (keyof Scores)[] = [];
    let best = prev.best;
    if (report.passed && report.scores) {
      const s = report.scores;
      for (const k of ["codeSize", "ticks", "drones", "energy"] as const) if (!prev.best || s[k] < prev.best[k]) improved.push(k);
      best = bestOf(prev.best, s);
    }
    const progress: LevelProgress = { solved: prev.solved || report.passed, best, attempts: prev.attempts + 1 };
    map[levelId] = progress;
    this.write(PROGRESS_KEY, JSON.stringify(map));
    return { progress, improved };
  }

  loadCode(levelId: string): string | null {
    try {
      return this.store?.getItem(CODE_PREFIX + levelId) ?? null;
    } catch {
      return null;
    }
  }

  saveCode(levelId: string, code: string): void {
    this.write(CODE_PREFIX + levelId, code);
  }

  clearCode(levelId: string): void {
    try {
      this.store?.removeItem(CODE_PREFIX + levelId);
    } catch {
      /* ignore */
    }
  }

  private write(key: string, value: string): void {
    try {
      this.store?.setItem(key, value);
    } catch {
      /* quota or disabled storage: progress just isn't saved */
    }
  }
}
