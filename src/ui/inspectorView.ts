// The drone inspector panel (DOM). Renders a DroneInspect: current action,
// status, LED, resources, call stack and locals when paused, top-level variables,
// broadcasts, errors with clickable line links, neighbours and the log.
// Every section folds (InspectorUi keeps which); arrays and objects show as a
// summary that opens one level per click; while paused, an eval box and watches.

import { isSilentStay, moveText } from "./diagnostics";
import type { DroneEvent, DroneInspect, EvalResult, SenseEntry, WorldSnapshot } from "../engine/types";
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
  /** Folds, value trees, the eval box and watches. Without it: everything open, values as text. */
  ui?: InspectorUi;
}

/** What the player has opened and typed in the pane; main.ts keeps it across re-renders (every tick). */
export interface InspectorUi {
  /** Is section `key` folded ("tick", "stack", "nb", "globals", "constants", "eval", "watches", ...)? */
  folded(key: string): boolean;
  toggleFold(key: string): void;
  /** Open value-tree paths: "g/frames", "g/frames/0", "l/step/w", "w/<expr>". */
  expanded: ReadonlySet<string>;
  toggleExpand(path: string): void;
  /** The eval box: one element for the page's life, so what is typed (and focus) survives re-renders. */
  evalInput: HTMLInputElement;
  /** The last eval of this pause. */
  evalResult: { expr: string; result: EvalResult } | null;
  /** Pinned expressions (this level's). */
  watches: readonly string[];
  pin(expr: string): void;
  unpin(expr: string): void;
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
const VIEW_MARKER = /^(function [\w$]*\(\)|\[\.\.\.\]|\{\.\.\.\}|<\w+>|\[\+\d+ more\])$/;
const MORE = /^\[\+(\d+) more\]$/;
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

// ---- value trees: big arrays and objects start as a summary that opens one level per click

/** Arrays and objects up to this long (as text, with nothing nested) show in full. */
const INLINE_MAX = 24;

const isObj = (v: DroneValue | undefined): v is DroneValue[] | { [k: string]: DroneValue } => v !== null && typeof v === "object";

/** A folded array or object's label: `Array(3)`, `{x, y, r, g, b}`; null for values shown in full
 *  (primitives, and short arrays and objects of primitives such as `[1, 2]` or `{x: 3, y: 4}`). */
export function summarize(v: DroneValue | undefined): string | null {
  if (!isObj(v)) return null;
  const vals = Array.isArray(v) ? v : Object.values(v);
  if (!vals.some(isObj) && formatValue(v, INLINE_MAX + 2).length <= INLINE_MAX) return null;
  if (Array.isArray(v)) {
    const more = typeof v.at(-1) === "string" ? MORE.exec(v.at(-1) as string) : null;
    return `Array(${more ? v.length - 1 + Number(more[1]) : v.length})`;
  }
  const keys = orderFields(Object.keys(v));
  return `{${keys.slice(0, 5).join(", ")}${keys.length > 5 ? ", …" : ""}}`;
}

/** One line of a value tree: a leaf's text, or a summary (closed or open, its children below it). */
export interface TreeLine {
  depth: number;
  /** Index or field name; null at the root. */
  key: string | null;
  text: string;
  path: string;
  state: "leaf" | "closed" | "open";
}

/** The lines `v` shows as, with the paths in `expanded` open. */
export function valueTree(v: DroneValue | undefined, path: string, expanded: ReadonlySet<string>, key: string | null = null, depth = 0, out: TreeLine[] = []): TreeLine[] {
  const sum = summarize(v);
  if (sum === null || !isObj(v)) {
    out.push({ depth, key, text: formatValue(v), path, state: "leaf" });
    return out;
  }
  const open = expanded.has(path);
  out.push({ depth, key, text: sum, path, state: open ? "open" : "closed" });
  if (!open) return out;
  if (Array.isArray(v)) v.forEach((x, i) => (typeof x === "string" && MORE.test(x) ? out.push({ depth: depth + 1, key: "…", text: x.slice(1, -1), path: `${path}/…`, state: "leaf" }) : valueTree(x, `${path}/${i}`, expanded, String(i), depth + 1, out)));
  else for (const k of orderFields(Object.keys(v))) valueTree(v[k], `${path}/${k}`, expanded, k, depth + 1, out);
  return out;
}

/** A value in the pane: as text, or (with ctx.ui) a tree. Hovering shows it in full. */
function valueNode(v: DroneValue | undefined, path: string, ctx: InspectorContext): Node {
  const title = formatValue(v, 2000);
  const ui = ctx.ui;
  const lines = ui ? valueTree(v, path, ui.expanded) : [];
  if (!ui || (lines.length === 1 && lines[0]!.state === "leaf")) return h("span", { title }, formatValue(v));
  const box = h("div", { class: "tv" });
  for (const l of lines) {
    const row = h("div", { class: "tv-row", ...(l.depth ? { style: `padding-left:${l.depth * 1.2}em` } : {}) }, l.key !== null ? h("span", { class: "tv-k" }, `${l.key}: `) : null);
    if (l.state === "leaf") row.append(h("span", null, l.text));
    else {
      const t = h("span", { class: "tv-toggle", role: "button", tabindex: "0", "aria-expanded": String(l.state === "open"), "data-path": l.path }, `${l.text} ${l.state === "open" ? "▾" : "▸"}`);
      t.onclick = () => ui.toggleExpand(l.path);
      t.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          ui.toggleExpand(l.path);
        }
      };
      row.append(t);
    }
    box.append(row);
  }
  box.title = title;
  return box;
}

/** Top-level variables split for the pane: those that change, and the constants (DroneInspect.constants). */
export function splitGlobals(d: Pick<DroneInspect, "globals" | "constants">): { vars: string[]; constants: string[] } {
  const all = Object.keys(d.globals).sort();
  const c = new Set(d.constants ?? []);
  return { vars: all.filter((k) => !c.has(k)), constants: all.filter((k) => c.has(k)) };
}

/** An eval's result: the value, or the error in red. */
function evalNode(r: EvalResult, path: string, ctx: InspectorContext): Node {
  if (!r.ok) return h("span", { class: "eval-err" }, r.error);
  const v = valueNode(r.value, path, ctx);
  return r.undone ? h("span", null, v, h("span", { class: "muted", title: "The expression changed the drone's memory (a function it called did); eval undid it" }, " (changes undone)")) : v;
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

/** A section of the pane; with ctx.ui its heading folds it (`key` names it in the fold state). */
function section(ctx: InspectorContext, key: string, title: string, ...children: Child[]): HTMLElement {
  const ui = ctx.ui;
  if (!ui) return h("section", { class: "insp-sec" }, h("h4", null, title), ...children);
  const folded = ui.folded(key);
  const head = h("h4", { class: "insp-fold", role: "button", tabindex: "0", "aria-expanded": String(!folded), title: folded ? "Show" : "Hide" }, h("span", { class: "fold-arrow" }, folded ? "▸" : "▾"), title);
  head.onclick = () => ui.toggleFold(key);
  head.onkeydown = (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      ui.toggleFold(key);
    }
  };
  return h("section", { class: `insp-sec${folded ? " folded" : ""}`, "data-sec": key }, head, ...(folded ? [] : children));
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
  // the eval box is moved, not rebuilt: keep its focus and caret
  const input = ctx.ui?.evalInput;
  const typing = !!input && typeof document !== "undefined" && document.activeElement === input;
  const caret = typing ? [input.selectionStart, input.selectionEnd] : null;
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
    ctx,
    "tick",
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
      for (const v of vars) t.append(h("tr", null, h("th", null, v.kind === "upvalue" ? `${v.name} ↑` : v.name), h("td", null, valueNode(v.value, `l/${f.name}/${v.name}`, ctx))));
      stack.append(head, vars.length ? t : h("div", { class: "muted indent" }, "(no locals in scope)"));
    }
    stackSec = section(ctx, "stack", d.paused ? "Call stack and locals" : "Call stack (step() continues next tick)", stack);
  }

  // Constants: top-level consts still as they were when setup ended (the VM's rule, constantGlobals()), folded by default
  const { vars: gk, constants: ck } = ctx.ui ? splitGlobals(d) : { vars: Object.keys(d.globals).sort(), constants: [] };
  const gRows = (ks: string[]) => kv(ks.map((k) => [k, valueNode(d.globals[k], `g/${k}`, ctx)]));
  const globals = section(ctx, "globals", "Top-level variables", gk.length ? gRows(gk) : h("div", { class: "muted" }, ck.length ? "(only constants)" : "(none)"));
  globals.title = "The top-level let and const variables: the drone's memory, kept from tick to tick";
  const consts = ck.length ? section(ctx, "constants", `Constants (${ck.length})`, gRows(ck)) : null;
  if (consts) consts.title = "Top-level consts whose value is still what it was at the end of setup";
  const nb = neighbours(d.id, ctx.snapshot);
  const nbEl = h("div", { class: "nb" });
  if (nb.length) nb.forEach((id, i) => nbEl.append(i ? " " : "", droneLink(id, ctx)));
  else nbEl.append(h("span", { class: "muted" }, "(none in comm range)"));
  const cols = h("div", { class: "insp-cols" }, section(ctx, "nb", `Neighbours (${nb.length})`, nbEl), globals);

  const dbg = debugSections(d, ctx);
  if (d.paused && stackSec) el.append(stackSec, ...dbg, cols, ...(consts ? [consts] : []), thisTick, ...notes);
  else el.append(thisTick, ...notes, ...(stackSec ? [stackSec] : []), ...dbg, cols, ...(consts ? [consts] : []));

  if (d.sensed) {
    const r = ctx.snapshot?.sensorRange ?? 2;
    const sec = section(ctx, "sense", `sense() (within ${r} cells)`, h("div", { class: d.sensed.length ? "" : "muted" }, describeSensed(d.sensed)));
    sec.title = "What sense() returns for this drone now: walls, pallets, shelves, stations and the map's edge, as {kind, dx, dy}";
    el.append(sec);
  }

  const bk = Object.keys(d.broadcasts);
  if (bk.length) el.append(section(ctx, "bcast", "Broadcasting (delivered next tick)", kv(bk.map((k) => [k, valueNode(d.broadcasts[k], `b/${k}`, ctx)]))));

  const evs = d.events.slice(-8).reverse();
  if (evs.length) el.append(section(ctx, "events", "Errors and events", ...evs.map((e) => eventRow(e, ctx))));

  const log = h("div", { class: "log" });
  if (d.log.length === 0) log.append(h("span", { class: "muted" }, "(empty)"));
  for (const l of d.log.slice(-20)) log.append(h("div", null, h("span", { class: "muted" }, `[${l.tick}] `), l.text));
  el.append(section(ctx, "log", "Log", log));
  el.scrollTop = scroll;
  if (typing && input.isConnected) {
    input.focus({ preventScroll: true });
    input.setSelectionRange(caret![0] ?? null, caret![1] ?? null);
  }
}

/** While paused at this drone: the eval box; and the watches whenever there are any. */
function debugSections(d: DroneInspect, ctx: InspectorContext): HTMLElement[] {
  const ui = ctx.ui;
  if (!ui) return [];
  const out: HTMLElement[] = [];
  if (d.paused) {
    const pin = h("button", { class: "small", title: "Keep this expression: it is evaluated again at every pause" }, "Pin");
    pin.onclick = () => {
      const expr = ui.evalInput.value.trim() || ui.evalResult?.expr;
      if (expr) ui.pin(expr);
    };
    const r = ui.evalResult;
    const res = r ? h("div", { class: "eval-out" }, h("code", null, r.expr), " = ", evalNode(r.result, `e/${r.expr}`, ctx)) : null;
    const sec = section(ctx, "eval", "Eval", h("div", { class: "eval-row" }, ui.evalInput, pin), res);
    sec.title = "Runs an expression as this drone, here: its locals, top-level variables and functions. Read-only: it can't move, broadcast or change any variable";
    out.push(sec);
  }
  if (ui.watches.length) {
    const got = new Map((d.watches ?? []).map((w) => [w.expr, w.result]));
    const t = h("table", { class: "kv watches" });
    for (const expr of ui.watches) {
      const r = got.get(expr);
      const unpin = h("button", { class: "small unpin", title: "Stop watching", "aria-label": `Stop watching ${expr}` }, "✕");
      unpin.onclick = () => ui.unpin(expr);
      t.append(h("tr", null, h("th", { title: expr }, expr), h("td", null, r ? evalNode(r, `w/${expr}`, ctx) : h("span", { class: "muted", title: "Watches are evaluated while this drone is paused" }, "—")), h("td", { class: "unpin-cell" }, unpin)));
    }
    out.push(section(ctx, "watches", "Watches", t));
  }
  return out;
}
