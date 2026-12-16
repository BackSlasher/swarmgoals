// Actionable crash report: which robots crashed, what each was trying to do,
// and buttons to rewind or to replay the crash tick stepping into a robot.

import type { CrashReport, DroneSnapshot, RunOutcome, WorldSnapshot } from "../engine/types";
import { stripLocation } from "./diagnostics";
import { describeRequest, h } from "./inspectorView";

export interface CrashActions {
  /** Rewind to the start of `tick`. */
  rewind(tick: number): void;
  selectDrone(id: number): void;
  /** Rewind to the start of `tick` and step into drone `id` there. */
  stepIntoAt(tick: number, id: number): void;
  /** Show a source line in the editor (errors and memory deaths). */
  gotoLine?(line: number): void;
}

/** True for deaths caused by a drone's own code failing (not a collision). */
export function isCodeDeath(c: CrashReport): boolean {
  return c.reason === "error" || c.reason === "memory";
}

/** " at line 12" or "". */
function atLine(c: CrashReport): string {
  return c.line ? ` at line ${c.line}` : "";
}

function reasonText(c: CrashReport): string {
  const cells = c.cells.map((p) => `(${p.x}, ${p.y})`).join(" / ");
  switch (c.reason) {
    case "contest":
      return `${c.drones.length} robots moved into the same cell ${cells}`;
    case "swap":
      return `two robots swapped cells ${cells} (passed through each other)`;
    case "blocked":
      return `a robot moved into ${cells}, but the robot there stayed put`;
    case "edge":
      return `a robot flew off the map at ${cells}`;
    case "obstacle":
      return `a robot hit an obstacle at ${cells}`;
    case "error":
      return `a robot's code failed${atLine(c)}: ${stripLocation(c.message ?? "runtime error")}`;
    case "memory":
      return `a robot's code ran out of memory${atLine(c)}`;
  }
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
      return `drone ${d[0]} hit an obstacle at ${at[0]}`;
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
  if (c.reason === "error") return "stopped: its step() raised an error";
  if (c.reason === "memory") return "dead: over the memory cap";
  if (!d.alive) return "fried: not moving";
  if (!d.idx && !d.idy) return "stayed put";
  return `tried to ${describeRequest(d.idx, d.idy)} into (${d.x + d.idx}, ${d.y + d.idy})`;
}

/** Render the crash report for `snap` into `el`, or hide `el` if the run did not crash. */
export function renderCrashReport(el: HTMLElement, snap: WorldSnapshot | null, act: CrashActions): void {
  const o = snap?.outcome;
  if (!snap || !o || o.kind !== "crash") {
    el.hidden = true;
    el.replaceChildren();
    return;
  }
  el.hidden = false;
  const tick = o.tick;
  const btn = (label: string, title: string, fn: () => void) => {
    const b = h("button", { title }, label);
    b.onclick = fn;
    return b;
  };
  el.replaceChildren(
    h("div", { class: "crash-title" }, `CRASH at tick ${tick}`),
    h(
      "div",
      { class: "crash-buttons" },
      btn("⏮ Rewind 5 ticks", `Go back to the start of tick ${Math.max(0, tick - 5)}`, () => act.rewind(Math.max(0, tick - 5))),
      btn("Rewind 1 tick", `Go back to just before the crash tick (${tick - 1})`, () => act.rewind(Math.max(0, tick - 1))),
    ),
  );
  for (const c of o.crashes) {
    const list = h("ul", null);
    for (const id of c.drones) {
      const d = snap.drones.find((x) => x.id === id);
      if (!d) continue;
      const link = h("a", { href: "#", class: "drone-link" }, `#${id}`);
      link.onclick = (e) => {
        e.preventDefault();
        act.selectDrone(id);
      };
      const into = btn("step into", `Replay tick ${tick} and pause at the first line of drone #${id}`, () => act.stepIntoAt(tick - 1, id));
      into.className = "small";
      const line = c.line;
      let toLine: HTMLElement | null = null;
      if (isCodeDeath(c) && line && act.gotoLine) {
        toLine = btn(`line ${line}`, `Show line ${line} in the editor`, () => act.gotoLine!(line));
        toLine.className = "small";
      }
      list.append(h("li", null, link, ` at (${d.x}, ${d.y}) ${crashDoing(d, c)}`, d.status ? ` — status "${d.status}"` : "", " ", toLine, toLine ? " " : "", into));
    }
    el.append(h("div", { class: "crash-item" }, h("div", null, reasonText(c)), list));
  }
}
