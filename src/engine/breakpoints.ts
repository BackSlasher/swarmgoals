// Breakpoints as the UI, the worker and the world share them, and as prefs and
// debug reports store them. A breakpoint is a source line, for every drone, or
// `{ line, drone }`, which pauses only drone `drone` (its host id, as shown
// "#7" in the UI). The plain-number form is what older saves hold, so they still
// load. A line carries at most one breakpoint.
//
// Each drone's VM gets only the lines it breaks on (breakpointLinesFor), into its
// own breakpoint bitmap, so a filter costs nothing while the drones run.

export type Breakpoint = number | { line: number; drone: number };

export const breakpointLine = (b: Breakpoint): number => (typeof b === "number" ? b : b.line);

/** The drone a breakpoint is limited to, or null for every drone. */
export const breakpointDrone = (b: Breakpoint): number | null => (typeof b === "number" ? null : b.drone);

const isLine = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;

/** Valid breakpoints from untrusted data (saved prefs, worker messages): one per
 *  line (the last one given wins), sorted by line. Anything else is dropped. */
export function normalizeBreakpoints(v: unknown): Breakpoint[] {
  if (!Array.isArray(v)) return [];
  const byLine = new Map<number, Breakpoint>();
  for (const b of v) {
    if (isLine(b)) byLine.set(b, b);
    else if (b !== null && typeof b === "object") {
      const { line, drone } = b as { line?: unknown; drone?: unknown };
      if (!isLine(line)) continue;
      if (drone === undefined || drone === null) byLine.set(line, line);
      else if (Number.isInteger(drone) && (drone as number) >= 0) byLine.set(line, { line, drone: drone as number });
    }
  }
  return [...byLine.keys()].sort((a, b) => a - b).map((l) => byLine.get(l)!);
}

/** The lines drone `droneId` breaks on, ascending. */
export function breakpointLinesFor(bps: readonly Breakpoint[], droneId: number): number[] {
  const out: number[] = [];
  for (const b of bps) if (typeof b === "number" || b.drone === droneId) out.push(breakpointLine(b));
  return out;
}
