// Aggregates drone errors into per-line groups for the editor and the problems
// list ("3 drones: cannot read `x` of undefined"). Pure: no DOM.

import type { DroneEventKind, DroneSnapshot, MoveOverride } from "../engine/types";

export interface ErrorGroup {
  /** Source line, or null when the error has none. */
  line: number | null;
  /** Message without the "chunk:line:" prefix (and the " (column N)" suffix). */
  message: string;
  /** 1-based column, when the error has one (load errors from the JS compiler). */
  column?: number;
  /** A drone event kind, or "override": a move() replaced by a later stay in the same tick. */
  kind: DroneEventKind | "override";
  /** Affected drones, ascending. */
  droneIds: number[];
  /** Latest tick at which one of them had this error. */
  lastTick: number;
}

const ERROR_KINDS: ReadonlySet<DroneEventKind> = new Set(["load", "error", "budget", "memory"]);

/** Strip a leading "chunkname:LINE: " so the same error groups across drones. */
export function stripLocation(message: string): string {
  return message.replace(/^[^\s:]{1,64}:\d+:\s*/, "");
}

/** Split the JS VM's " (column N)" suffix off a load error: "`var` is not supported ... (column 3)". */
export function splitColumn(message: string): { message: string; column?: number } {
  const m = / \(column (\d+)\)$/.exec(message);
  return m ? { message: message.slice(0, m.index), column: Number(m[1]) } : { message };
}

/** A load error for people: "drone:2: `var` is not supported ... (column 3)" becomes
 *  "line 2, column 3: `var` is not supported ...". Other messages pass through. */
export function describeLoadError(message: string): string {
  const m = /^[^\s:]{1,64}:(\d+):\s*/.exec(message);
  if (!m) return message;
  const { message: rest, column } = splitColumn(message.slice(m[0].length));
  return `line ${m[1]}${column !== undefined ? `, column ${column}` : ""}: ${rest}`;
}

/** Group every drone's last error by (kind, line, message). Sorted by line, then message. */
export function groupErrors(drones: readonly DroneSnapshot[]): ErrorGroup[] {
  const groups = new Map<string, ErrorGroup>();
  for (const d of drones) {
    const e = d.lastError;
    if (!e || !ERROR_KINDS.has(e.kind)) continue;
    const { message, column } = splitColumn(stripLocation(e.message));
    const key = `${e.kind}\u0000${e.line ?? ""}\u0000${column ?? ""}\u0000${message}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { line: e.line, ...(column !== undefined && { column }), message, kind: e.kind, droneIds: [], lastTick: e.tick }));
    g.droneIds.push(d.id);
    g.lastTick = Math.max(g.lastTick, e.tick);
  }
  const out = [...groups.values()];
  for (const g of out) g.droneIds.sort((a, b) => a - b);
  out.sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || a.message.localeCompare(b.message));
  return out;
}

/** A cheap key that changes when the groups would render differently. */
export function errorsKey(groups: readonly ErrorGroup[]): string {
  return groups.map((g) => `${g.kind}:${g.line}:${g.message}:${g.droneIds.join(".")}:${g.lastTick}`).join("|");
}

/** "move(0, 1)" / "stop()" / "lift()" / "drop()" for messages. */
export function moveText(dx: number, dy: number, stop = false, act?: "lift" | "drop"): string {
  return act ? `${act}()` : stop ? "stop()" : `move(${dx}, ${dy})`;
}

/** Is this override the classic trap: a real move silently replaced by move() that
 *  works out to (0, 0)? (A deliberate stop() or a move replaced by another move is
 *  a normal pattern and is only reported in the inspector.) */
export function isSilentStay(o: MoveOverride): boolean {
  return (o.dx !== 0 || o.dy !== 0) && !o.act && !o.byStop && !o.byAct && o.byDx === 0 && o.byDy === 0;
}

/** One sentence for a replaced move. */
export function describeOverride(o: MoveOverride): string {
  const by = `${moveText(o.byDx, o.byDy, o.byStop, o.byAct)}${o.byLine !== null ? ` on line ${o.byLine}` : ""}`;
  const effect = o.byAct ? `so the drone did ${o.byAct}() instead` : o.byDx === 0 && o.byDy === 0 ? "so the drone stayed put" : `so the drone did ${moveText(o.byDx, o.byDy)} instead`;
  return `${moveText(o.dx, o.dy, false, o.act)} was replaced by ${by} in the same tick, ${effect}. Only the last move() in a tick counts.`;
}

/** Group drones whose latest replaced move is a silent stay (see isSilentStay), by line pair. */
export function groupOverrides(drones: readonly DroneSnapshot[]): ErrorGroup[] {
  const groups = new Map<string, ErrorGroup>();
  for (const d of drones) {
    const o = d.lastOverride;
    if (!o || !isSilentStay(o)) continue;
    const message = describeOverride(o);
    const key = `${o.line ?? ""}\u0000${message}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { line: o.line, message, kind: "override", droneIds: [], lastTick: o.tick }));
    g.droneIds.push(d.id);
    g.lastTick = Math.max(g.lastTick, o.tick);
  }
  const out = [...groups.values()];
  for (const g of out) g.droneIds.sort((a, b) => a - b);
  out.sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || a.message.localeCompare(b.message));
  return out;
}
