// "Debug report": a JSON snapshot of what the player is looking at, for bug
// reports. Copied to the clipboard (and downloadable) from the top bar button.
// Pure data assembly here; main.ts gathers the inputs.

import type { Breakpoint } from "../engine/breakpoints";

export interface DebugReportInput {
  app: string;
  route: string;
  context: { kind: string; id: string; title: string };
  test: string | null;
  runState: string;
  tick: number | null;
  hash: string;
  pause: unknown;
  selected: number | null;
  inspect: unknown;
  code: string;
  codeMatchesLoaded: boolean;
  /** A line (all drones) or `{ line, drone }` (that drone only). */
  breakpoints: Breakpoint[];
  errors: unknown;
  lastSubmit: unknown;
  snapshot: unknown;
  viewport: { width: number; height: number; dpr: number };
  userAgent: string;
}

/** JSON would write NaN, Infinity and -Infinity (in drone variables, say) as null: write them as the strings "NaN", "Infinity", "-Infinity". */
const keepNonFinite = (_k: string, v: unknown): unknown => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v);

export function buildDebugReport(i: DebugReportInput, createdAt: string): string {
  return JSON.stringify({ kind: "swarmgoals-debug-report", format: 1, createdAt, ...i }, keepNonFinite, 2);
}

export function reportFileName(i: Pick<DebugReportInput, "context" | "tick">): string {
  const safe = i.context.id.replace(/[^a-z0-9-]+/gi, "-");
  return `swarmgoals-report-${safe}-t${i.tick ?? 0}.json`;
}

export function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
