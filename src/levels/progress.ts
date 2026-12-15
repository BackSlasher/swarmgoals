// Per-level progress: solved flag, best scores (each metric kept
// independently), and the player's last code (through CodeStore). Storage is
// a JsonStore (src/storage.ts), localStorage by default; a missing or broken
// store degrades to "nothing saved" and never throws.

import { bestOf, type Scores } from "../engine/scoring";
import { appStore, type JsonStore, MemoryStore } from "../storage";
import { CodeStore } from "../ui/codeStore";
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
