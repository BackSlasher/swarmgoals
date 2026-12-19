// Crash wording: which robots crashed and what each was trying to do. The
// actionable report (rewind, step into a robot) is the Results tab's crash
// card (resultsPanel.ts); the toast shows crashSummary().

import type { CrashReport, DroneSnapshot, RunOutcome } from "../engine/types";
import { stripLocation } from "./diagnostics";
import { describeRequest } from "./inspectorView";

/** True for deaths caused by a drone's own code failing (not a collision). */
export function isCodeDeath(c: CrashReport): boolean {
  return c.reason === "error" || c.reason === "memory";
}

/** " at line 12" or "". */
function atLine(c: CrashReport): string {
  return c.line ? ` at line ${c.line}` : "";
}

function andList(ids: readonly number[]): string {
  if (ids.length <= 1) return ids.join("");
  return `${ids.slice(0, -1).join(", ")} and ${ids[ids.length - 1]}`;
}

function cell(p: { x: number; y: number }): string {
  return `(${p.x}, ${p.y})`;
}

/** One crash in a sentence: "drones 3 and 7 both moved into (5, 4)". */
export function crashSentence(c: CrashReport): string {
  const d = c.drones;
  const at = c.cells.map(cell);
  switch (c.reason) {
    case "contest":
      return `drones ${andList(d)} ${d.length === 2 ? "both" : "all"} moved into ${at[0]}`;
    case "swap":
      return `drones ${andList(d)} swapped cells ${at.join(" and ")}`;
    case "blocked":
      return d.length >= 2 ? `drone ${d[0]} moved into ${at[0]}, but drone ${d[1]} stayed there` : `drone ${d[0]} moved into ${at[0]}, but the drone there stayed put`;
    case "edge":
      return `drone ${d[0]} flew off the map at ${at[0]}`;
    case "obstacle":
      if (c.hit === "shelf") return `drone ${d[0]} drove the shelf it carries into a resting shelf at ${at[0]}`;
      return `drone ${d[0]} hit ${c.hit === "pallet" ? "a pallet" : "an obstacle"} at ${at[0]}`;
    case "error":
      return `drone ${d[0]}'s code failed${atLine(c)}: ${stripLocation(c.message ?? "runtime error")}`;
    case "memory":
      return `drone ${d[0]} ran out of memory${atLine(c)}`;
  }
}

/** The crash to headline: a root cause (contest, swap, edge, obstacle) rather than a
 *  "blocked" drone further down a queue, which only crashed because of it. */
export function primaryCrash(o: RunOutcome | null | undefined): CrashReport | null {
  if (!o || o.kind !== "crash" || o.crashes.length === 0) return null;
  return o.crashes.find((c) => c.reason !== "blocked") ?? o.crashes[0]!;
}

/** "Crash at tick 42: drones 3 and 7 both moved into (5, 4)" (+ "and N more"), or null. */
export function crashSummary(o: RunOutcome | null | undefined): string | null {
  const c = primaryCrash(o);
  if (!c || o?.kind !== "crash") return null;
  const more = o.crashes.length > 1 ? ` (and ${o.crashes.length - 1} more crash${o.crashes.length > 2 ? "es" : ""})` : "";
  return `Crash at tick ${o.tick}: ${crashSentence(c)}${more}`;
}

/** Every drone involved in a crash outcome, ascending. */
export function crashDrones(o: RunOutcome | null | undefined): number[] {
  if (!o || o.kind !== "crash") return [];
  return [...new Set(o.crashes.flatMap((c) => c.drones))].sort((a, b) => a - b);
}

/** What a crashed drone was doing: "tried to move right into (3, 4)", "stayed put"... */
export function crashDoing(d: DroneSnapshot, c: CrashReport): string {
  if (c.reason === "error") return stripLocation(c.message ?? "").startsWith("assert failed") ? "stopped: its own assert() failed" : "stopped: its step() raised an error";
  if (c.reason === "memory") return "dead: over the memory cap";
  if (!d.alive) return "fried: not moving";
  if (!d.idx && !d.idy) return "stayed put";
  return `tried to ${describeRequest(d.idx, d.idy)} into (${d.x + d.idx}, ${d.y + d.idy})`;
}
