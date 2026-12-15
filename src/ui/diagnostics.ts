// Aggregates drone errors into per-line groups for the editor and the problems
// list ("3 drones: attempt to index a nil value"). Pure: no DOM.

import type { DroneEventKind, DroneSnapshot } from "../engine/types";

export interface ErrorGroup {
  /** Source line, or null when the error has none. */
  line: number | null;
  /** Message without the "chunk:line:" prefix. */
  message: string;
  kind: DroneEventKind;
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

/** Group every drone's last error by (kind, line, message). Sorted by line, then message. */
export function groupErrors(drones: readonly DroneSnapshot[]): ErrorGroup[] {
  const groups = new Map<string, ErrorGroup>();
  for (const d of drones) {
    const e = d.lastError;
    if (!e || !ERROR_KINDS.has(e.kind)) continue;
    const message = stripLocation(e.message);
    const key = `${e.kind}\u0000${e.line ?? ""}\u0000${message}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { line: e.line, message, kind: e.kind, droneIds: [], lastTick: e.tick }));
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
