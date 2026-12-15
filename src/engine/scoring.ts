// Scoring rules (Zachtronics-style; lower is better for every metric).
//
// - Code size: the number of Lua tokens in the player's source, excluding
//   comments and whitespace. Every keyword, name, number literal, string
//   literal (a whole string, including long [[...]] strings, is one token) and
//   operator or punctuation mark (`..`, `==`, `(`, `,` ...) counts as 1.
//   Malformed input never throws: an unterminated string or comment runs to
//   the end of the source and counts as one token (or zero for a comment);
//   any other unexpected character counts as one token.
// - Ticks: the tick on which the goal completed, worst case over the level's
//   test seeds.
// - Drones: the level's drone count (players can't choose it yet).
// - Energy: cells moved by all drones plus drone-ticks with the LED on (any
//   channel > 0, sampled at the end of each tick), worst case over seeds.

import type { WorldStats } from "./types";

const MULTI_OPS = ["...", "..", "==", "~=", "<=", ">=", "<<", ">>", "//", "::"];

function isDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}
function isNameStart(c: string): boolean {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";
}
function isNameChar(c: string): boolean {
  return isNameStart(c) || isDigit(c);
}

/** If src[i] starts a long bracket ([[ or [=*[), return its level, else -1. */
function longBracketLevel(src: string, i: number): number {
  if (src[i] !== "[") return -1;
  let j = i + 1;
  while (src[j] === "=") j++;
  return src[j] === "[" ? j - i - 1 : -1;
}

/** Index just past the long bracket starting at i with the given level (or src.length). */
function skipLong(src: string, i: number, level: number): number {
  const close = "]" + "=".repeat(level) + "]";
  const end = src.indexOf(close, i + level + 2);
  return end < 0 ? src.length : end + close.length;
}

/** Split Lua source into tokens (comments and whitespace dropped). */
export function luaTokens(src: string): string[] {
  const out: string[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v") {
      i++;
      continue;
    }
    if (c === "-" && src[i + 1] === "-") {
      const lvl = longBracketLevel(src, i + 2);
      if (lvl >= 0) i = skipLong(src, i + 2, lvl);
      else {
        const nl = src.indexOf("\n", i);
        i = nl < 0 ? n : nl + 1;
      }
      continue;
    }
    const start = i;
    if (isNameStart(c)) {
      while (i < n && isNameChar(src[i]!)) i++;
    } else if (isDigit(c) || (c === "." && isDigit(src[i + 1] ?? ""))) {
      const hex = c === "0" && (src[i + 1] === "x" || src[i + 1] === "X");
      if (hex) i += 2;
      for (;;) {
        const d = src[i] ?? "";
        const expChar = hex ? d === "p" || d === "P" : d === "e" || d === "E";
        if (expChar && (src[i + 1] === "+" || src[i + 1] === "-")) i += 2;
        else if (isNameChar(d) || d === ".") i++;
        else break;
      }
    } else if (c === '"' || c === "'") {
      i++;
      while (i < n && src[i] !== c && src[i] !== "\n") i += src[i] === "\\" ? 2 : 1;
      i = Math.min(n, i + 1);
    } else if (longBracketLevel(src, i) >= 0) {
      i = skipLong(src, i, longBracketLevel(src, i));
    } else {
      const op = MULTI_OPS.find((o) => src.startsWith(o, i));
      i += op ? op.length : 1;
    }
    out.push(src.slice(start, i));
  }
  return out;
}

export function codeSize(src: string): number {
  return luaTokens(src).length;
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
