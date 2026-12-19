// Pure helpers for the Results tab, the test chips and the goal-progress pill
// (no DOM, so they are unit tested): goal progress in words, the short result
// of a test, a chip's label and status, and the Results tab badge.

import type { GoalState, RunOutcome } from "../engine/types";
import type { TestCase } from "../engine/testcase";
import type { TestResult } from "../verify/verify";

/** "orders 1/4 done" (and how many are waiting to go home), for an "orders" goal. */
export function ordersProgress(g: GoalState): string | null {
  if (!g.orders) return null;
  const done = g.orders.filter((o) => o.done).length;
  const home = g.orders.filter((o) => o.picked && !o.done).length;
  return `orders ${done}/${g.orders.length} done${home ? ` (${home} picked, on the way home)` : ""}`;
}

/** "pixels 2/12 · hold 0/10", "checkpoint 1/3 · hold 4/10", "orders 1/4 done", or "" without a goal. */
export function goalProgress(g: GoalState | null | undefined): string {
  if (!g?.defined) return "";
  const parts: string[] = [];
  if (g.checkpoints > 1) parts.push(`${g.label ? `${g.label}: ` : ""}checkpoint ${g.checkpoint}/${g.checkpoints}`);
  const orders = ordersProgress(g);
  if (orders !== null && g.checkpoint < g.checkpoints) {
    parts.push(orders);
    if (g.holdTicks > 1) parts.push(`hold ${g.heldFor}/${g.holdTicks}`);
  } else if (g.checkpoint < g.checkpoints) {
    if (g.targets && g.filled !== undefined) parts.push(`pixels ${g.filled}/${g.targets.length}`);
    else if (g.checkpoints === 1) parts.push(`checkpoint ${g.checkpoint}/${g.checkpoints}`);
    parts.push(`hold ${g.heldFor}/${g.holdTicks}`);
  }
  return parts.join(" · ");
}

/** The one goal-progress pill in the top bar: pixels while a picture is being formed, else checkpoints. */
export function goalPill(g: GoalState | null | undefined): { text: string; done: boolean } | null {
  if (!g?.defined) return null;
  if (g.checkpoint >= g.checkpoints) return { text: "goal reached", done: true };
  if (g.targets && g.filled !== undefined) return { text: `pixels ${g.filled}/${g.targets.length}`, done: false };
  if (g.orders) return { text: `orders ${g.orders.filter((o) => o.done).length}/${g.orders.length}`, done: false };
  return { text: `${g.checkpoints > 1 && g.label ? `${g.label}: ` : ""}checkpoint ${g.checkpoint}/${g.checkpoints}`, done: false };
}

/** A verification reason cut to its headline: "crash at tick 9: drones ..." -> "crash at tick 9". */
export function shortReason(reason: string): string {
  const i = reason.indexOf(":");
  return i > 0 ? reason.slice(0, i) : reason;
}

/** What a live run says about its own test: "crash at tick 8", "goal at tick 28", "time limit at tick 300". */
export function liveReason(o: RunOutcome | null | undefined): { text: string; passed: boolean } | null {
  if (!o) return null;
  if (o.kind === "crash") return { text: `crash at tick ${o.tick}`, passed: false };
  if (o.kind === "goal") return { text: `goal at tick ${o.tick}`, passed: true };
  return { text: `time limit at tick ${o.tick}`, passed: false };
}

export type TestStatus = "passed" | "failed" | null;

/** A test's ✓/✕: the last check's result, else (for the test on the field) the live run's outcome. */
export function testStatus(i: number, active: number, results: readonly (TestResult | undefined)[], live: RunOutcome | null | undefined): TestStatus {
  const r = results[i];
  if (r) return r.passed ? "passed" : "failed";
  if (i === active) {
    const l = liveReason(live);
    if (l) return l.passed ? "passed" : "failed";
  }
  return null;
}

/** "1 gappy" for the active chip of a level with several tests, "2" for the others, "Test 1" for a lone test. */
export function chipLabel(t: TestCase, index: number, active: boolean, count: number): string {
  if (count === 1) return t.name;
  const n = String(index + 1);
  return active && t.label ? `${n} ${t.label}` : n;
}

export type Badge = { text: string; tone: "bad" | "ok" | "warn" | "info"; title: string } | null;

/** The Results tab's badge: a crash, then the last check, then code problems in a run that continues. */
export function resultsBadge(o: {
  crashed: boolean;
  loadError: boolean;
  verdict: { kind: "running" } | { kind: "done"; passed: number; total: number } | { kind: "failed" } | null;
  problems: number;
}): Badge {
  if (o.crashed) return { text: "✕", tone: "bad", title: "The run crashed" };
  if (o.loadError) return { text: "✕", tone: "bad", title: "The code failed to load" };
  const v = o.verdict;
  if (v?.kind === "running") return { text: "…", tone: "info", title: "Checking every test" };
  if (v?.kind === "failed") return { text: "✕", tone: "bad", title: "The check failed to run" };
  if (v?.kind === "done") {
    return v.passed === v.total
      ? { text: `✓ ${v.passed}/${v.total}`, tone: "ok", title: "Solved: every test passes" }
      : { text: `✕ ${v.passed}/${v.total}`, tone: "bad", title: `${v.total - v.passed} of ${v.total} tests failed` };
  }
  if (o.problems) return { text: `▲ ${o.problems}`, tone: "warn", title: `${o.problems} code problem${o.problems === 1 ? "" : "s"}` };
  return null;
}
