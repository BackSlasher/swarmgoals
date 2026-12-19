// Scoring rules (Zachtronics-style; lower is better for every metric).
//
// - Code size: the number of JavaScript tokens in the player's source (acorn's
//   tokenizer), excluding comments and whitespace. Every keyword, name, number
//   literal, string literal (a whole string is one token), each piece of a
//   template literal, and every operator or punctuation mark (`===`, `(`, `,`
//   ...) counts as 1. Semicolons and the backquotes around template literals
//   are free, so code with or without semicolons scores the same.
//   Malformed input never throws: at a syntax error (an unterminated string,
//   a stray character, ...) the rest of that line counts as one token and
//   counting resumes on the next line.
// - Ticks: the tick on which the goal completed, worst case over the level's
//   test seeds.
// - Drones: the level's drone count (players can't choose it yet); the largest
//   one when tests differ in size.
// - Energy: cells moved by all drones plus drone-ticks with the LED on (any
//   channel > 0, sampled at the end of each tick), worst case over seeds.

import { tokenizer, tokTypes as tt } from "acorn";
import type { WorldStats } from "./types";

/** Split JS source into the tokens that count (comments, whitespace, `;` and backquotes dropped). */
export function jsTokens(src: string): string[] {
  const out: string[] = [];
  let offset = 0;
  let rest = src;
  for (;;) {
    try {
      for (const t of tokenizer(rest, { ecmaVersion: "latest", sourceType: "script", allowHashBang: true })) {
        if (t.type === tt.semi || t.type === tt.backQuote) continue;
        out.push(rest.slice(t.start, t.end));
      }
      return out;
    } catch (e) {
      // acorn reports the offset of the problem; count the rest of that line as one token.
      const pos = typeof (e as { pos?: unknown }).pos === "number" ? (e as { pos: number }).pos : rest.length;
      const nl = rest.indexOf("\n", pos);
      const end = nl < 0 ? rest.length : nl;
      out.push(rest.slice(pos, end));
      if (nl < 0) return out;
      offset += nl + 1;
      rest = src.slice(offset);
    }
  }
}

export function codeSize(src: string): number {
  return jsTokens(src).length;
}

export function energyOf(stats: Pick<WorldStats, "moves" | "ledTicks">): number {
  return stats.moves + stats.ledTicks;
}

export interface Scores {
  codeSize: number;
  ticks: number;
  drones: number;
  energy: number;
}

export const SCORE_KEYS: (keyof Scores)[] = ["codeSize", "ticks", "drones", "energy"];

/** The scores a level shows: the Drones score only where it can vary
 *  (LevelFile.scoreDrones); elsewhere it is every solution's fleet size. */
export function shownScoreKeys(scoreDrones: boolean | undefined): (keyof Scores)[] {
  return scoreDrones ? SCORE_KEYS : SCORE_KEYS.filter((k) => k !== "drones");
}

export const SCORE_LABELS: Record<keyof Scores, string> = {
  codeSize: "Code size (tokens)",
  ticks: "Ticks (worst seed)",
  drones: "Drones",
  energy: "Energy (worst seed)",
};

/** Per-metric best (each metric kept independently, like Zachtronics histograms). */
export function bestOf(a: Scores | null, b: Scores): Scores {
  if (!a) return { ...b };
  return {
    codeSize: Math.min(a.codeSize, b.codeSize),
    ticks: Math.min(a.ticks, b.ticks),
    drones: Math.min(a.drones, b.drones),
    energy: Math.min(a.energy, b.energy),
  };
}
