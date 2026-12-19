// The drone inspector panel (DOM). Renders a DroneInspect: current action,
// status, LED, resources, call stack and locals when paused, top-level variables,
// broadcasts, errors with clickable line links, neighbours and the log.

import { isSilentStay, moveText } from "./diagnostics";
import type { DroneEvent, DroneInspect, SenseEntry, WorldSnapshot } from "../engine/types";
import type { DroneValue } from "../engine/vm";
import { animalOf, mascotLabel } from "./animals";
import { orderFields } from "./planView";

/** When the goal assigns picture cells: drone `id`'s mascot, its own cell and whether it is
 *  there: "the duck · its spot (6, 6): in place", "... on (7, 5), which wants the cat (drone 3)".
 *  Null in other levels, which show no animals. */
export function describeMascot(id: number, x: number, y: number, snap: WorldSnapshot | null): string | null {
  const name = `the ${animalOf(id).name}`;
  const targets = snap?.goal.targets ?? [];
  if (!targets.some((c) => c.drone !== undefined)) return null;
  const mine = targets.find((c) => c.drone === id);
  const here = targets.find((c) => c.x === x && c.y === y);
  const spot = mine ? `its spot (${mine.x}, ${mine.y})` : "no spot in this picture";
  if (mine && mine.x === x && mine.y === y) return `${name} · ${spot}: in place`;
  if (here?.drone !== undefined) return `${name} · ${spot}; now on (${x}, ${y}), which wants ${mascotLabel(here.drone)}`;
  return `${name} · ${spot}`;
}

export interface InspectorContext {
  snapshot: WorldSnapshot | null;
  limits: { instructionBudget: number; memoryCap: number } | null;
  onGotoLine(line: number): void;
  onSelectDrone(id: number): void;
  /** Source text of a line of the code the drones are running, if known. */
  sourceLine?(line: number): string | null;
}

/** "last tick ended at line 14: move(1, 0)" as text, or null. */
export function describeLastEnd(d: DroneInspect, sourceLine?: (line: number) => string | null): { text: string; line: number | null; code: string | null } | null {
  const e = d.lastEnd;
  if (!e) return null;
  const code = e.line !== null ? (sourceLine?.(e.line)?.trim() ?? null) : null;
  if (e.kind === "error") return { text: e.line !== null ? `tick ${e.tick} ended with an error at line ${e.line}` : `tick ${e.tick} ended with an error`, line: e.line, code };
  if (e.kind === "budget") return { text: e.line !== null ? `tick ${e.tick} ran out of budget at line ${e.line}` : `tick ${e.tick} ran out of budget`, line: e.line, code };
  if (e.line === null) return { text: `tick ${e.tick}: step() made no API calls`, line: null, code: null };
  return { text: `last tick (${e.tick}) ended at line ${e.line}`, line: e.line, code };
}

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<string, string>> | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) if (v !== undefined) el.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** Strings the VM's inspection view uses for what it doesn't copy: functions, and values
 *  nested too deep. Shown as they are, not quoted. */
const VIEW_MARKER = /^(function [\w$]*\(\)|\[\.\.\.\]|\{\.\.\.\}|<\w+>)$/;
const IDENT = /^([A-Za-z_$][\w$]*|0|[1-9]\d*)$/;

/** A drone's value as JavaScript would write it: `[1, 2]`, `{x: 3, y: 4}`, `"text"`, `null`,
 *  `undefined`. Cut to `max` characters with an ellipsis. */
export function formatValue(v: DroneValue | undefined, max = 120): string {
  let s: string;
  if (v === undefined) s = "undefined";
  else if (v === null) s = "null";
  else if (typeof v === "string") s = VIEW_MARKER.test(v) ? v : JSON.stringify(v);
  else if (typeof v === "object") s = jsLiteral(v);
  else s = String(v);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function jsLiteral(v: DroneValue[] | { [k: string]: DroneValue }): string {
  if (Array.isArray(v)) return `[${v.map((x) => formatValue(x, 40)).join(", ")}]`;
  // fields in the plan table's order: x, y, then r, g, b, then the rest alphabetically
  const parts = orderFields(Object.keys(v)).map((k) => `${IDENT.test(k) ? k : JSON.stringify(k)}: ${formatValue(v[k], 40)}`);
  return `{${parts.join(", ")}}`;
}

// The field is a horizontal plane: y grows forward, away from the viewer.
const DIRS: Record<string, string> = { "1,0": "right", "-1,0": "left", "0,1": "forward", "0,-1": "back" };

export function describeMove(dx: number, dy: number, x: number, y: number): string {
  if (!dx && !dy) return "staying put";
  return `moving ${DIRS[`${dx},${dy}`] ?? `(${dx}, ${dy})`} to (${x + dx}, ${y + dy})`;
}

/** The engine-known current action, in words. */
export function describeAction(d: DroneInspect): string {
  if (d.lost) return `lost: ${d.lost.cause} at tick ${d.lost.tick}. The level took it out of the show (not your code); it has vanished and says nothing more`;
  if (!d.alive) return d.vmState === "dead" ? "dead (memory cap exceeded)" : "fried: no longer runs; stays as an obstacle";
  if (d.paused) {
    const sofar = d.tickIntent && (d.tickIntent.dx || d.tickIntent.dy) ? `; so far this tick: ${describeMove(d.tickIntent.dx, d.tickIntent.dy, d.x, d.y)}` : "";
    const where = d.paused.tick === 0 ? " in setup: the top-level code, before tick 1" : d.paused.booting ? " while booting: the top-level code, before its first step()" : sofar;
    return `paused at line ${d.paused.line} (${d.paused.reason})${where}`;
  }
  if (d.booting) return `booting: sits dark on its cell and runs no code until tick ${d.bootTick}; neighbours see it with no data`;
  if (d.tickIntent !== undefined) {
    if (d.tickIntent === null) return `not run yet this tick (last tick: ${describeRequest(d.intent.dx, d.intent.dy)})`;
    return `this tick: ${describeMove(d.tickIntent.dx, d.tickIntent.dy, d.x, d.y)} (applied at the end of the tick)`;
  }
  if (d.vmState === "suspended") return "thinking: step() ran out of budget and continues next tick";
  return `last tick: ${describeRequest(d.intent.dx, d.intent.dy)}`;
}

/** A move already requested in a completed tick (the position has been updated since). */
export function describeRequest(dx: number, dy: number): string {
  if (!dx && !dy) return "stayed put";
  return `move ${DIRS[`${dx},${dy}`] ?? `(${dx}, ${dy})`}`;
}

function lineLink(line: number | null, ctx: InspectorContext, label?: string): Node {
  if (line === null || line < 1) return document.createTextNode(label ?? "");
  const a = h("a", { href: "#", class: "line-link", title: `Show line ${line} in the editor` }, label ?? `line ${line}`);
  a.onclick = (e) => {
    e.preventDefault();
    ctx.onGotoLine(line);
  };
  return a;
}

function droneLink(id: number, ctx: InspectorContext): Node {
  const a = h("a", { href: "#", class: "drone-link" }, `#${id}`);
  a.onclick = (e) => {
    e.preventDefault();
    ctx.onSelectDrone(id);
  };
  return a;
}

function bar(used: number, cap: number | undefined, unit: string, approx = false): Node {
  const pct = cap ? Math.min(100, (used / cap) * 100) : 0;
  const n = `${approx ? "≈ " : ""}${used.toLocaleString()}`;
  const text = cap ? `${n} / ${cap.toLocaleString()} ${unit} (${pct.toFixed(0)}%)` : `${n} ${unit}`;
  const fill = h("div", { class: `bar-fill${pct >= 90 ? " hot" : ""}`, style: `width:${pct}%` });
  return h("div", { class: "bar" }, fill, h("span", null, text));
}

/** What the memory figure is: the JS VM estimates what the drone's values hold. */
export const MEMORY_TITLE = "An estimate of the bytes this drone's values hold: its variables' strings, arrays and objects (plan() data and garbage don't count). Over the cap, the drone dies.";

function section(title: string, ...children: Child[]): HTMLElement {
  return h("section", { class: "insp-sec" }, h("h4", null, title), ...children);
}

function kv(rows: ([string, Node | string] | [string, Node | string, string])[]): HTMLElement {
  const t = h("table", { class: "kv" });
  for (const [k, v, title] of rows) t.append(h("tr", title ? { title } : null, h("th", null, k), h("td", null, v)));
  return t;
}

function eventRow(e: DroneEvent, ctx: InspectorContext): HTMLElement {
  return h("div", { class: `ev ev-${e.kind}` }, `[${e.tick}] ${e.kind} `, lineLink(e.line, ctx), e.line !== null ? ": " : "", e.message);
}

function neighbours(id: number, snap: WorldSnapshot | null): number[] {
  if (!snap) return [];
  const out: number[] = [];
  for (let i = 0; i < snap.links.length; i += 2) {
    if (snap.links[i] === id) out.push(snap.links[i + 1]!);
    else if (snap.links[i + 1] === id) out.push(snap.links[i]!);
  }
  return out.sort((a, b) => a - b);
}

/** What a robot senses, in a line: "pallet ahead (0, 1); wall (1, 0); 5 edge cells". Edge cells
 *  are counted, not listed (a robot in a corner has many). */
export function describeSensed(sensed: readonly SenseEntry[]): string {
  if (sensed.length === 0) return "nothing: no wall, pallet or edge in range";
  const where = (e: SenseEntry) => (e.dx === 0 && e.dy === 1 ? " ahead" : e.dx === 0 && e.dy === 0 ? " here" : "");
  const parts = sensed.filter((e) => e.kind !== "edge").map((e) => `${e.kind}${e.name !== undefined ? ` ${e.name}` : ""}${where(e)} (${e.dx}, ${e.dy})`);
  const edges = sensed.length - parts.length;
  if (edges) parts.push(`${edges} edge cell${edges === 1 ? "" : "s"}`);
  return parts.join("; ");
}

/** Render a drone into the Drone tab. Order: the head (LED, id, position, state, mascot); while
 *  paused the call stack and locals come first, then neighbours and top-level variables side by side, then
 *  this tick (action, status, LED, instructions, memory) and the rest; otherwise this tick first. */
export function renderInspector(el: HTMLElement, d: DroneInspect | null, ctx: InspectorContext): void {
  const scroll = el.scrollTop;
  el.replaceChildren();
  if (!d) {
    el.append(h("div", { class: "muted insp-empty" }, "No drone selected. Click a drone, an error, or pause at a breakpoint."));
    return;
  }
  const [r, g, b] = d.led;
  const mascot = describeMascot(d.id, d.x, d.y, ctx.snapshot);
  const state = d.lost ? "LOST" : d.alive ? (d.paused ? "PAUSED" : d.booting ? "booting" : d.vmState === "suspended" ? "thinking" : "alive") : d.vmState.toUpperCase();
  el.append(
    h(
      "div",
      { class: "insp-head" },
      h("span", { class: "led", style: `background:rgb(${r},${g},${b})`, title: `LED rgb(${r}, ${g}, ${b})` }),
      h("b", null, `Drone #${d.id}`),
      h("span", { class: "muted" }, `${d.lost ? "was at" : "at"} (${d.x}, ${d.y})`),
      h("span", { class: `pill pill-${state.toLowerCase()}`, ...(d.lost ? { title: `${d.lost.cause} at tick ${d.lost.tick}` } : {}) }, state),
    ),
    ...(mascot !== null ? [h("div", { class: "insp-mascot muted" }, mascot)] : []),
  );

  const thisTick = section(
    d.paused?.tick === 0 ? "Setup (before tick 1)" : d.paused?.booting ? `Booting (tick ${d.paused.tick}, before its first step())` : "This tick",
    kv([
      ["action", describeAction(d)],
      ...(d.carrying !== undefined ? [["carrying()", d.carrying === null ? "null (nothing)" : JSON.stringify(d.carrying)] as [string, string]] : []),
      ["status()", d.status ? JSON.stringify(d.status) : "—"],
      ["LED", `rgb(${r}, ${g}, ${b})`],
      ["instructions", bar(d.paused ? d.paused.instructions : d.instructionsLastTick, ctx.limits?.instructionBudget, d.paused ? "so far" : "last tick")],
      ["memory held", bar(d.memoryUsed, ctx.limits?.memoryCap, "B", true), MEMORY_TITLE],
    ]),
  );

  const notes: Node[] = [];
  const le = d.paused ? null : describeLastEnd(d, ctx.sourceLine);
  if (le) {
    const row = h("div", { class: "insp-lastend", title: "Where this drone's step() last did something: its last API call, or the line it failed at" });
    row.append(le.line !== null ? lineLink(le.line, ctx, le.text) : le.text);
    if (le.code) row.append(": ", h("code", null, le.code.length > 60 ? `${le.code.slice(0, 59)}…` : le.code));
    notes.push(row);
  }
  const ov = ctx.snapshot?.drones.find((x) => x.id === d.id)?.lastOverride;
  if (ov) {
    const row = h("div", { class: `insp-override${isSilentStay(ov) ? " warn" : ""}`, title: "move() and stop() only set this tick's move; a later call in the same tick replaces an earlier one" });
    row.append(`Tick ${ov.tick}: `, ov.line !== null ? lineLink(ov.line, ctx, `line ${ov.line}`) : "a call", `'s ${moveText(ov.dx, ov.dy, false, ov.act)} was replaced by `, ov.byLine !== null ? lineLink(ov.byLine, ctx, `line ${ov.byLine}`) : "a later call", `'s ${moveText(ov.byDx, ov.byDy, ov.byStop, ov.byAct)}.`);
    notes.push(row);
  }
  if (d.lastError) {
    notes.push(h("div", { class: `insp-error ev-${d.lastError.kind}` }, `Last ${d.lastError.kind} (tick ${d.lastError.tick}) `, lineLink(d.lastError.line, ctx), d.lastError.line !== null ? ": " : "", d.lastError.message));
  }

  let stackSec: HTMLElement | null = null;
  if (d.callStack && d.callStack.length) {
    const stack = h("div", { class: "stack" });
    for (const f of d.callStack) {
      const vars = (d.locals ?? []).filter((v) => v.frame === f.frame);
      const head = h("div", { class: `frame-head${f.frame === 0 ? " top" : ""}` }, `${f.frame === 0 ? "▶ " : "  "}${f.name.startsWith("(") ? f.name : `${f.name}()`} `, f.line > 0 ? lineLink(f.line, ctx) : f.what === "C" ? "[built-in]" : `[${f.what}]`);
      const t = h("table", { class: "kv vars" });
      for (const v of vars) t.append(h("tr", null, h("th", null, v.kind === "upvalue" ? `${v.name} ↑` : v.name), h("td", { title: formatValue(v.value, 2000) }, formatValue(v.value))));
      stack.append(head, vars.length ? t : h("div", { class: "muted indent" }, "(no locals in scope)"));
    }
    stackSec = section(d.paused ? "Call stack and locals" : "Call stack (step() continues next tick)", stack);
  }

  const gk = Object.keys(d.globals).sort();
  const globals = section(
    "Top-level variables",
    gk.length ? kv(gk.map((k) => [k, h("span", { title: formatValue(d.globals[k]!, 2000) }, formatValue(d.globals[k]!))])) : h("div", { class: "muted" }, "(none)"),
  );
  globals.title = "The top-level let and const variables: the drone's memory, kept from tick to tick";
  const nb = neighbours(d.id, ctx.snapshot);
  const nbEl = h("div", { class: "nb" });
  if (nb.length) nb.forEach((id, i) => nbEl.append(i ? " " : "", droneLink(id, ctx)));
  else nbEl.append(h("span", { class: "muted" }, "(none in comm range)"));
  const cols = h("div", { class: "insp-cols" }, section(`Neighbours (${nb.length})`, nbEl), globals);

  if (d.paused && stackSec) el.append(stackSec, cols, thisTick, ...notes);
  else el.append(thisTick, ...notes, ...(stackSec ? [stackSec] : []), cols);

  if (d.sensed) {
    const r = ctx.snapshot?.sensorRange ?? 2;
    const sec = section(`sense() (within ${r} cells)`, h("div", { class: d.sensed.length ? "" : "muted" }, describeSensed(d.sensed)));
    sec.title = "What sense() returns for this drone now: walls, pallets, shelves, stations and the map's edge, as {kind, dx, dy}";
    el.append(sec);
  }

  const bk = Object.keys(d.broadcasts);
  if (bk.length) el.append(section("Broadcasting (delivered next tick)", kv(bk.map((k) => [k, formatValue(d.broadcasts[k]!)]))));

  const evs = d.events.slice(-8).reverse();
  if (evs.length) el.append(section("Errors and events", ...evs.map((e) => eventRow(e, ctx))));

  const log = h("div", { class: "log" });
  if (d.log.length === 0) log.append(h("span", { class: "muted" }, "(empty)"));
  for (const l of d.log.slice(-20)) log.append(h("div", null, h("span", { class: "muted" }, `[${l.tick}] `), l.text));
  el.append(section("Log", log));
  el.scrollTop = scroll;
}
