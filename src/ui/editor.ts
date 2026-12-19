// The drone code editor: CodeMirror 6 with JavaScript highlighting (the drone
// JS subset, src/jsvm), a breakpoint gutter, the debugger's current-line
// highlight, drone-error diagnostics and, as you type, the subset compiler's
// load errors.

import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { invertedEffects, isolateHistory } from "@codemirror/commands";
import { HighlightStyle, LanguageSupport, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { javascriptLanguage, localCompletionSource } from "@codemirror/lang-javascript";
import { type Diagnostic, forceLinting, linter, lintGutter } from "@codemirror/lint";
import { EditorState, MapMode, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutter, hoverTooltip, MatchDecorator, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { type FormatResult, formatCode, textChanges } from "./format";
import { type ApiDoc, apiDocsFor, apiNameAt, METHOD_DOCS, NAMESPACES } from "./apiDocs";
import type { ErrorGroup } from "./diagnostics";
import { describeShape, type Field, fieldAt, type Shape, type ShapeEnv, shapeBeforeDot } from "./shapes";
import type { DroneValue } from "../engine/vm";
import { type Breakpoint, breakpointDrone, breakpointLine, normalizeBreakpoints } from "../engine/breakpoints";

// ---------------------------------------------------------------- breakpoints
// One breakpoint per line, for every drone or for one drone (shown as a badge
// with its id). A plain click toggles an all-drones breakpoint; right-click,
// Shift+click, a long press or Shift+F9 opens a small menu with the choices.

/** Set (drone: null for every drone, or an id) or remove (bp: null) the breakpoint on the line starting at `pos`. */
const breakpointEffect = StateEffect.define<{ pos: number; bp: { drone: number | null } | null }>({
  map: (v, mapping) => ({ pos: mapping.mapPos(v.pos), bp: v.bp }),
});
const clearBreakpointsEffect = StateEffect.define<null>();
/** Replace every breakpoint (Format code, and undoing or redoing it): at line starts. */
const replaceBreakpointsEffect = StateEffect.define<readonly { pos: number; drone: number | null }[]>({
  map: (v, mapping) => v.map((b) => ({ pos: mapping.mapPos(b.pos), drone: b.drone })),
});

/** How a breakpoint behaves, for its tooltip (the rule is in docs/jsvm.md, section 7). */
const BREAKPOINT_HELP =
  "Click to remove; right-click, Shift+click, long-press or Shift+F9 for options.\n" +
  "Pauses when a drone reaches this line, but not inside a callback written on this same line (like `r => r === null`): step into to enter it.";

class BreakpointMarker extends GutterMarker {
  constructor(readonly drone: number | null) {
    super();
  }
  override eq(other: GutterMarker): boolean {
    return other instanceof BreakpointMarker && other.drone === this.drone;
  }
  override toDOM() {
    const el = document.createElement("span");
    el.className = "cm-bp-dot";
    if (this.drone === null) el.textContent = "●";
    else {
      // the dot becomes a badge with the drone's id
      el.classList.add("cm-bp-filtered");
      el.dataset.drone = String(this.drone);
      el.append(Object.assign(document.createElement("span"), { className: "cm-bp-badge", textContent: String(this.drone) }));
    }
    el.title = `${this.drone === null ? "Breakpoint: all drones" : `Breakpoint: only drone #${this.drone}`}\n${BREAKPOINT_HELP}`;
    return el;
  }
}
const allDronesMarker = new BreakpointMarker(null);
const droneMarkers = new Map<number, BreakpointMarker>();
const markerFor = (drone: number | null): BreakpointMarker => {
  if (drone === null) return allDronesMarker;
  let m = droneMarkers.get(drone);
  if (!m) droneMarkers.set(drone, (m = new BreakpointMarker(drone)));
  return m;
};

const breakpointState = StateField.define<RangeSet<BreakpointMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(clearBreakpointsEffect)) set = RangeSet.empty;
      else if (e.is(replaceBreakpointsEffect)) set = RangeSet.of(e.value.map((b) => markerFor(b.drone).range(b.pos)), true);
      else if (e.is(breakpointEffect)) {
        const { pos, bp } = e.value;
        set = set.update({ filter: (from) => from !== pos });
        if (bp) set = set.update({ add: [markerFor(bp.drone).range(pos)], sort: true });
      }
    }
    return set;
  },
});

/** Every breakpoint: its line start and drone. */
function breakpointRanges(state: EditorState): { pos: number; drone: number | null }[] {
  const out: { pos: number; drone: number | null }[] = [];
  for (const iter = state.field(breakpointState).iter(); iter.value; iter.next()) out.push({ pos: iter.from, drone: iter.value.drone });
  return out;
}

/** Undo and redo of a Format code put the breakpoints back exactly where they were. */
const breakpointHistory = invertedEffects.of((tr) =>
  tr.docChanged && tr.effects.some((e) => e.is(replaceBreakpointsEffect)) ? [replaceBreakpointsEffect.of(breakpointRanges(tr.startState))] : [],
);

/** The breakpoint on the line starting at `lineStart`: undefined if none, else its drone (null: every drone). */
function breakpointAt(state: EditorState, lineStart: number): number | null | undefined {
  let found: number | null | undefined;
  state.field(breakpointState).between(lineStart, lineStart, (_from, _to, m) => {
    found = m.drone;
  });
  return found;
}

function setBreakpointAt(view: EditorView, pos: number, bp: { drone: number | null } | null): void {
  view.dispatch({ effects: breakpointEffect.of({ pos: view.state.doc.lineAt(pos).from, bp }) });
}

function toggleBreakpointAt(view: EditorView, pos: number): void {
  const line = view.state.doc.lineAt(pos);
  setBreakpointAt(view, line.from, breakpointAt(view.state, line.from) === undefined ? { drone: null } : null);
}

/** The breakpoints, by line: a line number (every drone) or `{ line, drone }`. One per line. */
function breakpointList(state: EditorState): Breakpoint[] {
  const byLine = new Map<number, Breakpoint>();
  const iter = state.field(breakpointState).iter();
  for (; iter.value; iter.next()) {
    const line = state.doc.lineAt(iter.from).number;
    byLine.set(line, iter.value.drone === null ? line : { line, drone: iter.value.drone });
  }
  return [...byLine.keys()].sort((a, b) => a - b).map((l) => byLine.get(l)!);
}

// ---- the breakpoint menu

let openMenu: { el: HTMLElement; close: () => void } | null = null;

/** The small menu for the breakpoint on the line at `pos`, at (x, y) in the viewport. */
function openBreakpointMenu(view: EditorView, pos: number, x: number, y: number, selectedDrone: () => number | null): void {
  openMenu?.close();
  const line = view.state.doc.lineAt(pos);
  const current = breakpointAt(view.state, line.from);
  const selected = selectedDrone();
  const menu = document.createElement("div");
  menu.className = "bp-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", `Breakpoint on line ${line.number}`);
  menu.append(Object.assign(document.createElement("div"), { className: "bp-menu-title", textContent: `Breakpoint · line ${line.number}` }));

  const close = (refocus = true) => {
    if (openMenu?.el !== menu) return;
    openMenu = null;
    menu.remove();
    document.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("blur", onBlur);
    if (refocus) view.focus();
  };
  const outside = (e: Event) => {
    if (!menu.contains(e.target as Node)) close(false);
  };
  const onBlur = () => close(false);
  const set = (bp: { drone: number | null } | null) => {
    setBreakpointAt(view, line.from, bp);
    close();
  };
  const item = (label: string, act: () => void, opts: { checked?: boolean; cls?: string } = {}): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", opts.checked === undefined ? "menuitem" : "menuitemradio");
    if (opts.checked !== undefined) b.setAttribute("aria-checked", String(opts.checked));
    if (opts.cls) b.className = opts.cls;
    b.textContent = label;
    b.onclick = act;
    menu.append(b);
    return b;
  };

  item("Break for all drones", () => set({ drone: null }), { checked: current === null });
  if (selected !== null) item(`Break only for drone #${selected}`, () => set({ drone: selected }), { checked: current === selected });
  const other = current !== undefined && current !== null && current !== selected ? current : null;
  const ask = item(other !== null ? `Break only for drone #${other}…` : "Break only for drone…", () => {
    form.hidden = false;
    input.focus();
    input.select();
  }, { checked: other !== null });
  const form = document.createElement("form");
  form.className = "bp-menu-ask";
  form.hidden = true;
  const input = Object.assign(document.createElement("input"), { type: "number", min: "0", step: "1", inputMode: "numeric", placeholder: "id", value: other !== null ? String(other) : selected !== null ? String(selected) : "" });
  input.setAttribute("aria-label", "Drone id");
  const ok = Object.assign(document.createElement("button"), { type: "submit", textContent: "Set" });
  form.append(Object.assign(document.createElement("span"), { textContent: "Drone #" }), input, ok);
  form.onsubmit = (e) => {
    e.preventDefault();
    const n = Number(input.value);
    if (input.value.trim() === "" || !Number.isInteger(n) || n < 0) {
      input.setCustomValidity("A drone id: a whole number from 0");
      input.reportValidity();
      return;
    }
    set({ drone: n });
  };
  input.oninput = () => input.setCustomValidity("");
  menu.append(form);
  ask.setAttribute("aria-haspopup", "true");
  if (current !== undefined) item("Remove breakpoint", () => set(null), { cls: "bp-menu-remove" });

  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll<HTMLElement>("button[role^=menuitem]")];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown" && document.activeElement !== input) items[(i + 1) % items.length]?.focus();
    else if (e.key === "ArrowUp" && document.activeElement !== input) items[(i - 1 + items.length) % items.length]?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  document.body.append(menu);
  // keep it on screen
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - r.height - 4))}px`;
  openMenu = { el: menu, close: () => close(false) };
  document.addEventListener("pointerdown", outside, true);
  window.addEventListener("blur", onBlur);
  menu.querySelector<HTMLElement>("button")?.focus();
}

/** Open the menu next to the gutter of the line at `pos` (keyboard: Shift+F9). */
function openBreakpointMenuAtLine(view: EditorView, pos: number, selectedDrone: () => number | null): void {
  const line = view.state.doc.lineAt(pos);
  view.dispatch({ effects: EditorView.scrollIntoView(line.from) });
  const c = view.coordsAtPos(line.from);
  const g = view.dom.getBoundingClientRect();
  openBreakpointMenu(view, line.from, g.left + 20, c ? c.bottom + 2 : g.top + 20, selectedDrone);
}

const LONG_PRESS_MS = 500;

function breakpointGutter(selectedDrone: () => number | null) {
  let longPress: ReturnType<typeof setTimeout> | null = null;
  let swallowClick = false; // a long press opened the menu: the click that follows must not toggle
  const cancel = () => {
    if (longPress !== null) clearTimeout(longPress);
    longPress = null;
  };
  return [
    breakpointState,
    breakpointHistory,
    gutter({
      class: "cm-bp-gutter",
      markers: (v) => v.state.field(breakpointState),
      initialSpacer: () => allDronesMarker,
      domEventHandlers: {
        mousedown(view, line, event) {
          const e = event as MouseEvent;
          if (e.button !== 0) return false; // the right button: contextmenu
          if (swallowClick) {
            swallowClick = false;
            return true;
          }
          if (e.shiftKey) openBreakpointMenu(view, line.from, e.clientX, e.clientY, selectedDrone);
          else toggleBreakpointAt(view, line.from);
          return true;
        },
        contextmenu(view, line, event) {
          const e = event as MouseEvent;
          e.preventDefault();
          cancel();
          if (openMenu === null) openBreakpointMenu(view, line.from, e.clientX, e.clientY, selectedDrone);
          return true;
        },
        pointerdown(view, line, event) {
          const e = event as PointerEvent;
          if (e.pointerType !== "touch") return false;
          cancel();
          swallowClick = false;
          const { clientX, clientY } = e;
          longPress = setTimeout(() => {
            longPress = null;
            swallowClick = true;
            openBreakpointMenu(view, line.from, clientX, clientY, selectedDrone);
          }, LONG_PRESS_MS);
          window.addEventListener("pointerup", cancel, { once: true });
          window.addEventListener("pointercancel", cancel, { once: true });
          return false;
        },
      },
    }),
  ];
}

// ---------------------------------------------------------------- current debug line

const currentLineEffect = StateEffect.define<number | null>();
const currentLineDeco = Decoration.line({ class: "cm-debug-line" });

const currentLineState = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(currentLineEffect)) continue;
      const n = e.value;
      deco = n !== null && n >= 1 && n <= tr.state.doc.lines ? Decoration.set([currentLineDeco.range(tr.state.doc.line(n).from)]) : Decoration.none;
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---------------------------------------------------------------- last step() line (inspector)

const lastLineEffect = StateEffect.define<number | null>();
const lastLineDeco = Decoration.line({ class: "cm-lastend-line" });

const lastLineState = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(lastLineEffect)) continue;
      const n = e.value;
      deco = n !== null && n >= 1 && n <= tr.state.doc.lines ? Decoration.set([lastLineDeco.range(tr.state.doc.line(n).from)]) : Decoration.none;
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---------------------------------------------------------------- API docs: hover and completion

function docDom(d: ApiDoc): HTMLElement {
  const root = document.createElement("div");
  root.className = "cm-apidoc";
  const add = (cls: string, text: string) => root.appendChild(Object.assign(document.createElement("div"), { className: cls, textContent: text }));
  add("cm-apidoc-sig", d.signature);
  add("cm-apidoc-sum", d.summary);
  add("cm-apidoc-ret", `Returns: ${d.returns}`);
  if (d.notes?.length) {
    const ul = document.createElement("ul");
    for (const n of d.notes) {
      // `code` spans as <code>
      const li = document.createElement("li");
      li.append(...n.split("`").map((part, i) => (i % 2 ? Object.assign(document.createElement("code"), { textContent: part }) : part)));
      ul.appendChild(li);
    }
    root.appendChild(ul);
  }
  return root;
}

/** True if `pos` is inside a comment or string token. */
function inCommentOrString(state: EditorState, pos: number): boolean {
  const name = syntaxTree(state).resolveInner(pos, 1).name;
  return /comment|string/i.test(name);
}

// ---------------------------------------------------------------- the level's API
// The game built-ins the level's robots have (LevelConfig.api; undefined: all).
// Completion, hover and the live load check follow it: a built-in the level
// lacks is neither offered nor documented, and naming it doesn't load.

const setApiEffect = StateEffect.define<readonly string[] | undefined>();
const apiState = StateField.define<readonly string[] | undefined>({
  create: () => undefined,
  update: (v, tr) => tr.effects.reduce((a, e) => (e.is(setApiEffect) ? e.value : a), v),
});

// The shown test's plan() value, for completing its fields (`plan().frames`, `me.x`).
const setPlanEffect = StateEffect.define<DroneValue>();
const planState = StateField.define<DroneValue>({
  create: () => undefined,
  update: (v, tr) => tr.effects.reduce((a, e) => (e.is(setPlanEffect) ? e.value : a), v),
});

const shapeEnv = (state: EditorState): ShapeEnv => ({ api: state.field(apiState), plan: state.field(planState, false) });

/** A field of a known object (`n.dx`, `me.x`): its doc. */
function fieldDom(name: string, f: Field): HTMLElement {
  const root = document.createElement("div");
  root.className = "cm-apidoc";
  root.appendChild(Object.assign(document.createElement("div"), { className: "cm-apidoc-sig", textContent: `${name}: ${describeShape(f.shape)}` }));
  if (f.doc) {
    const sum = document.createElement("div");
    sum.className = "cm-apidoc-sum";
    sum.append(...f.doc.split("`").map((part, i) => (i % 2 ? Object.assign(document.createElement("code"), { textContent: part }) : part)));
    root.appendChild(sum);
  }
  return root;
}

const apiHover = hoverTooltip((view, pos) => {
  if (inCommentOrString(view.state, pos)) return null;
  const line = view.state.doc.lineAt(pos);
  const hit = apiNameAt(line.text, pos - line.from, view.state.field(apiState));
  if (hit) return { pos: line.from + hit.from, end: line.from + hit.to, above: true, create: () => ({ dom: docDom(hit.doc) }) };
  const f = fieldAt(view.state, pos, shapeEnv(view.state));
  return f ? { pos: f.from, end: f.to, above: true, create: () => ({ dom: fieldDom(f.name, f.field) }) } : null;
});

const completionOf = (d: ApiDoc) => ({
  label: d.name,
  type: d.kind === "method" ? "method" : "function",
  detail: d.signature,
  info: () => docDom(d),
  apply: d.apply ?? d.name,
  boost: 10,
});

const LENGTH_DOC = METHOD_DOCS.filter((d) => d.name === "length");

/** What to offer after `value.` when the shape of value is known: an object's fields (a
 *  neighbour's id, dx, dy, dist and data; pos()'s x and y; the plan's keys), an array's methods,
 *  a string's length. Null: not known, offer the generic list. */
function memberOptions(s: Shape | null) {
  if (!s) return null;
  if (s.kind === "array") return METHOD_DOCS.map(completionOf);
  if (s.kind === "string") return LENGTH_DOC.map(completionOf);
  if (s.kind !== "object") return null;
  const fields = Object.entries(s.fields);
  if (!fields.length) return null;
  return fields.map(([name, f], i) => ({
    label: name,
    type: "property",
    detail: describeShape(f.shape),
    info: () => fieldDom(name, f),
    boost: 20 - Math.min(i, 19) / 20, // in their own order: id, dx, dy, dist, data
  }));
}

/** Completion: the drone API and the Math/Object/Array helpers by name; after `value.`, what
 *  value has when its shape is known (src/ui/shapes.ts), else the array methods and `length`
 *  (`ns.map`, `plan().length`). */
function completeApi(ctx: CompletionContext): CompletionResult | null {
  if (inCommentOrString(ctx.state, ctx.pos)) return null;
  // `value.meth`, where value is not one of the namespaces (Math, Object, Array)
  const member = ctx.matchBefore(/([\w$]+|[)\]])\s*\.\w*$/);
  if (member) {
    const dot = member.text.lastIndexOf(".");
    const target = /^[\w$]+/.exec(member.text)?.[0];
    if (target && /^\d/.test(target)) return null; // a number: 0.5
    if (!target || !NAMESPACES.has(target)) {
      const dotEnd = member.from + dot + 1;
      const options = memberOptions(shapeBeforeDot(ctx.state, dotEnd, shapeEnv(ctx.state))) ?? METHOD_DOCS.map(completionOf);
      return { from: dotEnd, options, validFor: /^\w*$/ };
    }
  }
  const word = ctx.matchBefore(/[\w.]*/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  const before = word.from > 0 ? ctx.state.sliceDoc(word.from - 1, word.from) : "";
  if (before === "." || before === "$") return null;
  return { from: word.from, options: apiDocsFor(ctx.state.field(apiState)).map(completionOf), validFor: /^[\w.]*$/ };
}

// ---------------------------------------------------------------- diagnostics: drone errors and live load errors

type Doc = EditorState["doc"];

/** The word (or single character) at 1-based `column` of a line, to underline. */
function tokenRange(line: { from: number; to: number; text: string }, column: number): { from: number; to: number } {
  const at = Math.max(0, Math.min(line.text.length, column - 1));
  const word = /^[\w$]+/.exec(line.text.slice(at))?.[0].length ?? 0;
  const from = line.from + at;
  const to = Math.min(line.to, from + Math.max(1, word));
  return to > from ? { from, to } : { from: line.from, to: line.to };
}

/** Drone error groups from the last run, at their line (and column, for load errors). */
function runDiagnostics(doc: Doc, groups: readonly ErrorGroup[], onSelectDrone: (id: number) => void): Diagnostic[] {
  return groups.map((g) => {
    const line = doc.line(g.line !== null && g.line >= 1 && g.line <= doc.lines ? g.line : 1);
    const range = g.column !== undefined && g.line !== null ? tokenRange(line, g.column) : { from: line.from, to: Math.max(line.from, line.to) };
    return {
      ...range,
      severity: g.kind === "budget" || g.kind === "override" ? "warning" : "error",
      source: g.kind === "override" ? "replaced move" : g.kind,
      message: `${g.droneIds.length} drone${g.droneIds.length === 1 ? "" : "s"}: ${g.message}${g.line === null ? " (no line)" : ""} — last at tick ${g.lastTick}`,
      actions: g.droneIds.slice(0, 4).map((id) => ({ name: `drone #${id}`, apply: () => onSelectDrone(id) })),
    };
  });
}

/** The run's errors changed: lint again. */
const runErrorsEffect = StateEffect.define<null>();

type Compiler = typeof import("../jsvm/compile");
let compiler: Promise<Compiler> | null = null;

/** The live check while typing (JS): the subset compiler's first load error, if any. The
 *  compiler (and acorn) load on first use, so they stay out of the page's first download. */
async function compileDiagnostics(doc: Doc, api: readonly string[] | undefined): Promise<Diagnostic[]> {
  compiler ??= import("../jsvm/compile");
  const { CompileError, compileProgram } = await compiler;
  try {
    compileProgram(doc.toString(), { api });
    return [];
  } catch (e) {
    if (!(e instanceof CompileError)) return [];
    const line = doc.line(Math.max(1, Math.min(doc.lines, e.line)));
    // an error about a whole expression (an argument, a comparison) underlines all of it
    const from = line.from + Math.max(0, Math.min(line.length, e.column - 1));
    const range = e.span ? { from, to: Math.min(doc.length, from + Math.max(1, e.span)) } : tokenRange(line, e.column);
    return [{ ...range, severity: "error", source: "won't load", message: e.message }];
  }
}

// ---------------------------------------------------------------- theme
// Colours and fonts are the theme's CSS custom properties (--code-*, --font-*,
// see src/ui/theme/), so switching themes needs no editor reconfiguration.

const v = (name: string) => `var(--${name})`;

const highlight = HighlightStyle.define([
  { tag: t.keyword, color: v("code-keyword"), fontWeight: "700" },
  { tag: [t.number, t.bool, t.null, t.atom], color: v("code-number") },
  { tag: t.propertyName, color: v("code-text") },
  { tag: [t.string, t.special(t.string)], color: v("code-string") },
  { tag: [t.comment, t.lineComment, t.blockComment], color: v("code-comment") },
  { tag: t.standard(t.variableName), color: v("code-builtin") },
  { tag: t.variableName, color: v("code-text") },
  { tag: [t.operator, t.punctuation, t.bracket], color: v("code-punctuation") },
]);

/** Keywords: never coloured as calls even when followed by "(". */
const KEYWORDS = new Set(["break", "case", "catch", "const", "continue", "delete", "do", "else", "for", "function", "if", "in", "instanceof", "let", "new", "of", "return", "switch", "typeof", "var", "void", "while"]);
const callMark = Decoration.mark({ class: "cm-call" });
/** Names followed by "(" are calls (move, light, plan, Math.floor, ns.map): the mockup's "function" colour. */
const callMatcher = new MatchDecorator({
  regexp: /(?<![\w$])[A-Za-z_$][\w.$]*(?=\s*\()/g,
  decorate: (add, from, to, match, view) => {
    if (KEYWORDS.has(match[0]) || inCommentOrString(view.state, from)) return;
    add(from, to, callMark);
  },
});
const callHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = callMatcher.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.decorations = callMatcher.updateDeco(u, this.decorations);
    }
  },
  { decorations: (p) => p.decorations },
);

const pageTheme = EditorView.theme(
  {
    "&": { height: "100%", fontSize: "13px", backgroundColor: v("code-bg"), color: v("code-punctuation") },
    ".cm-scroller": { fontFamily: v("font-mono"), lineHeight: "20px", fontVariantLigatures: "none" },
    ".cm-content": { caretColor: v("code-cursor"), padding: "6px 0" },
    ".cm-cursor, .cm-dropCursor": { borderLeft: `2px solid ${v("code-cursor")}` },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { backgroundColor: `${v("code-selection")} !important` },
    ".cm-call": { color: v("code-function") },
    ".cm-gutters": { backgroundColor: v("code-bg"), border: "none", color: v("code-gutter-text") },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: v("code-gutter-active-text") },
    ".cm-activeLine": { backgroundColor: v("code-active-line") },
    ".cm-foldGutter .cm-gutterElement": { color: v("code-gutter-text"), padding: "0 2px" },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 6px 0 4px", minWidth: "26px" },
    ".cm-foldPlaceholder": { backgroundColor: "var(--glass-hi)", border: "none", color: v("muted"), borderRadius: "6px", padding: "0 6px" },
    ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": { backgroundColor: "transparent", outline: `1px solid ${v("accent2")}`, borderRadius: "2px", color: "inherit" },
    ".cm-nonmatchingBracket, &.cm-focused .cm-nonmatchingBracket": { outline: `1px solid ${v("danger")}`, backgroundColor: "transparent" },
    ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--accent3) 25%, transparent)", outline: "1px solid color-mix(in srgb, var(--accent3) 60%, transparent)" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "color-mix(in srgb, var(--accent) 35%, transparent)" },
    ".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--accent2) 14%, transparent)" },
    // breakpoints
    ".cm-bp-gutter": { minWidth: "18px", cursor: "pointer" },
    ".cm-bp-gutter .cm-gutterElement": { padding: "0 2px 0 6px", textAlign: "center" },
    ".cm-bp-gutter .cm-gutterElement:hover": { backgroundColor: "color-mix(in srgb, var(--code-breakpoint) 18%, transparent)", borderRadius: "0 6px 6px 0" },
    ".cm-bp-dot": { position: "relative", color: v("code-breakpoint"), fontSize: "12px", lineHeight: "1", textShadow: `0 0 8px ${v("code-breakpoint")}` },
    ".cm-bp-badge": {
      display: "inline-block", minWidth: "14px", height: "14px", padding: "0 3px", boxSizing: "border-box", borderRadius: "7px", verticalAlign: "middle",
      backgroundColor: v("code-breakpoint"), color: v("code-bg"), font: `800 10px/14px ${v("font-ui")}`, textAlign: "center", textShadow: "none",
      boxShadow: `0 0 8px ${v("code-breakpoint")}`,
    },
    // the line the debugger is paused at, and the selected drone's last line
    ".cm-debug-line": { background: `${v("code-paused-line")} !important`, boxShadow: `inset 3px 0 0 ${v("code-paused-bar")}` },
    ".cm-lastend-line": { backgroundColor: v("code-last-line"), boxShadow: `inset 3px 0 0 ${v("code-last-bar")}` },
    // diagnostics
    ".cm-lintRange-error": { backgroundImage: "none", textDecoration: `underline wavy ${v("danger")}`, textUnderlineOffset: "3px", textDecorationSkipInk: "none" },
    ".cm-lintRange-warning": { backgroundImage: "none", textDecoration: `underline wavy ${v("warning")}`, textUnderlineOffset: "3px", textDecorationSkipInk: "none" },
    ".cm-gutter-lint": { width: "14px" },
    ".cm-gutter-lint .cm-gutterElement": { padding: "0 2px" },
    ".cm-lint-marker": { width: "10px", height: "10px", marginTop: "5px" },
    ".cm-lint-marker-error": { content: "none", backgroundImage: "none", backgroundColor: v("danger"), borderRadius: "50%", boxShadow: `0 0 8px ${v("danger")}` },
    ".cm-lint-marker-warning": { content: "none", backgroundImage: "none", backgroundColor: v("warning"), clipPath: "polygon(50% 0, 100% 100%, 0 100%)" },
    ".cm-diagnostic": { padding: "6px 10px 6px 12px", fontFamily: v("font-ui"), fontSize: "12.5px", color: v("text") },
    ".cm-diagnostic-error": { borderLeft: `4px solid ${v("danger")}` },
    ".cm-diagnostic-warning": { borderLeft: `4px solid ${v("warning")}` },
    ".cm-diagnosticSource": { color: v("muted"), opacity: "1" },
    ".cm-diagnosticAction": { backgroundColor: "var(--glass-hi)", border: `1.5px solid ${v("line")}`, color: v("text"), borderRadius: "99px", padding: "1px 10px", marginLeft: "6px", font: "inherit", fontSize: "12px" },
    ".cm-tooltip-lint": { maxWidth: "520px" },
    // tooltips and the autocomplete popup: opaque surface, rounded, thin border
    ".cm-tooltip": { backgroundColor: v("surface"), color: v("text"), border: `1.5px solid ${v("line")}`, borderRadius: "14px", boxShadow: "0 10px 30px color-mix(in srgb, var(--well) 80%, transparent)", overflow: "hidden" },
    ".cm-tooltip .cm-tooltip-arrow:before": { borderTopColor: v("line"), borderBottomColor: v("line") },
    ".cm-tooltip .cm-tooltip-arrow:after": { borderTopColor: v("surface"), borderBottomColor: v("surface") },
    ".cm-tooltip-hover": { borderColor: "color-mix(in srgb, var(--accent2) 45%, transparent)" },
    // the info panel (.cm-completionInfo) is a child of the autocomplete tooltip, positioned beside it: that tooltip must
    // not clip (the rounded list clips itself)
    ".cm-tooltip.cm-tooltip-autocomplete": { overflow: "visible" },
    ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: v("font-mono"), fontSize: "12.5px", maxHeight: "15em", padding: "4px", borderRadius: "12.5px" },
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "2px 10px 2px 6px", borderRadius: "8px", lineHeight: "20px" },
    ".cm-tooltip-autocomplete ul li[aria-selected]": { background: "color-mix(in srgb, var(--accent2) 22%, transparent)", color: v("text") },
    ".cm-completionIcon": { color: v("code-function"), opacity: "1", width: "1.1em", paddingRight: "8px" },
    ".cm-completionIcon-function:after": { content: "'ƒ'", fontStyle: "normal" },
    ".cm-completionIcon-property:after": { content: "'•'", fontStyle: "normal" }, // a field: n.dx, me.x
    ".cm-completionLabel": { color: v("code-function") },
    ".cm-completionMatchedText": { textDecoration: "none", color: v("accent3"), fontWeight: "700" },
    ".cm-completionDetail": { color: v("muted"), fontStyle: "normal", marginLeft: "10px" },
    ".cm-tooltip.cm-completionInfo": { padding: "0", marginLeft: "4px" },
    ".cm-apidoc": { maxWidth: "420px", padding: "8px 12px", fontFamily: v("font-ui"), fontSize: "12.5px", lineHeight: "1.45", color: v("text") },
    ".cm-apidoc-sig": { fontFamily: v("font-mono"), fontWeight: "700", color: v("code-function"), marginBottom: "4px" },
    ".cm-apidoc-ret": { color: v("success"), marginTop: "4px" },
    ".cm-apidoc code": { fontFamily: v("font-mono"), fontSize: "12px", color: v("text") },
    ".cm-apidoc ul": { margin: "4px 0 0", paddingLeft: "16px", color: v("muted") },
    ".cm-panels": { backgroundColor: v("surface"), color: v("text"), borderColor: v("line") },
    ".cm-panels input, .cm-panels button": { fontSize: "12px" },
  },
  { dark: true },
);

// ---------------------------------------------------------------- API

/** The drone language: the JS subset (src/jsvm), parsed by the Lezer JS grammar (indentation,
 *  folding, bracket matching). No stock snippets: they offer class, try and other constructs
 *  the subset rejects. Completion offers the drone API and names in scope. */
const language = new LanguageSupport(javascriptLanguage, [
  javascriptLanguage.data.of({ autocomplete: completeApi }),
  javascriptLanguage.data.of({ autocomplete: localCompletionSource }),
]);

export interface CodeEditorOptions {
  parent: HTMLElement;
  doc: string;
  onChange?(code: string): void;
  onBreakpointsChange?(bps: Breakpoint[]): void;
  /** The drone selected in the UI, offered by the breakpoint menu ("Break only for drone #N"). */
  selectedDrone?(): number | null;
}

export class CodeEditor {
  readonly view: EditorView;
  private lastBreakpoints = "[]";
  private readonly selectedDrone: () => number | null;
  /** The last run's drone errors, shown with the live load check. */
  private runErrors: { groups: readonly ErrorGroup[]; onSelectDrone: (id: number) => void } = { groups: [], onSelectDrone: () => {} };

  constructor(opts: CodeEditorOptions) {
    this.selectedDrone = () => opts.selectedDrone?.() ?? null;
    const notify = EditorView.updateListener.of((u) => {
      if (u.docChanged) opts.onChange?.(u.state.doc.toString());
      const bps = breakpointList(u.state);
      const key = JSON.stringify(bps);
      if (key !== this.lastBreakpoints) {
        this.lastBreakpoints = key;
        opts.onBreakpointsChange?.(bps);
      }
    });
    // One lint source for both, so neither replaces the other: the run's errors, then the
    // compiler's load error unless the run already reports it.
    const lint = linter(
      async (view) => {
        const doc = view.state.doc;
        const { groups, onSelectDrone } = this.runErrors;
        const run = runDiagnostics(doc, groups, onSelectDrone);
        const api = view.state.field(apiState);
        const live = (await compileDiagnostics(doc, api)).filter((d) => !groups.some((g) => g.kind === "load" && g.message === d.message));
        if (view.state.doc !== doc || view.state.field(apiState) !== api) return run; // changed meanwhile: the next pass checks again
        return [...run, ...live];
      },
      { delay: 400, needsRefresh: (u) => u.transactions.some((tr) => tr.effects.some((e) => e.is(runErrorsEffect) || e.is(setApiEffect))) },
    );
    this.view = new EditorView({
      parent: opts.parent,
      state: EditorState.create({
        doc: opts.doc,
        extensions: [
          breakpointGutter(this.selectedDrone),
          apiState,
          planState,
          basicSetup,
          lintGutter(),
          lint,
          language,
          apiHover,
          lastLineState,
          EditorState.tabSize.of(2),
          syntaxHighlighting(highlight),
          callHighlighter,
          pageTheme,
          currentLineState,
          notify,
        ],
      }),
    });
  }

  get code(): string {
    return this.view.state.doc.toString();
  }

  /** The game built-ins the level's robots have (LevelConfig.api; undefined: all of them), for
   *  completion, hover and the live load check. */
  setApi(api: readonly string[] | undefined): void {
    if (this.view.state.field(apiState) === api) return;
    this.view.dispatch({ effects: setApiEffect.of(api) });
  }

  /** The shown test's plan() value (LevelConfig.plan), for completing its fields. */
  setPlan(plan: DroneValue): void {
    if (this.view.state.field(planState) === plan) return;
    this.view.dispatch({ effects: setPlanEffect.of(plan) });
  }

  /** Replace the whole document (clears breakpoints, diagnostics and the debug line). */
  setCode(code: string, breakpoints: readonly Breakpoint[] = []): void {
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: code }, effects: [clearBreakpointsEffect.of(null), currentLineEffect.of(null), lastLineEffect.of(null)] });
    this.setErrors([], () => {});
    this.setBreakpoints(breakpoints);
  }

  /** Format the code in the starters' style (src/ui/format.ts): one transaction, so one undo
   *  restores it. Breakpoints stay on their statements: each follows the first token of its line
   *  (dropped if that token is gone, or if another breakpoint already has the line). The cursor
   *  stays by its token. Code that doesn't parse is left alone: the result says on which line. */
  async format(): Promise<FormatResult> {
    const doc = this.view.state.doc;
    const before = doc.toString();
    const r = await formatCode(before);
    if (!r.ok || r.code === before) return r;
    if (this.view.state.doc !== doc) return { ok: false, line: null, message: "The code changed while formatting: try again." };
    const state = this.view.state;
    const changes = state.changes(textChanges(before, r.code));
    const newDoc = changes.apply(doc);
    const bps: { pos: number; drone: number | null }[] = [];
    const taken = new Set<number>();
    for (const b of breakpointRanges(state)) {
      const line = doc.lineAt(b.pos);
      const indent = /^\s*/.exec(line.text)![0].length;
      const at = changes.mapPos(line.from + indent, 1, indent < line.length ? MapMode.TrackAfter : MapMode.TrackDel);
      if (at === null) continue; // its first token is gone
      const from = newDoc.lineAt(at).from;
      if (taken.has(from)) continue; // lines joined: the first breakpoint keeps it
      taken.add(from);
      bps.push({ pos: from, drone: b.drone });
    }
    this.view.dispatch({
      changes,
      effects: replaceBreakpointsEffect.of(bps),
      scrollIntoView: true,
      userEvent: "format",
      annotations: isolateHistory.of("full"),
    });
    return r;
  }

  /** By line: a line number (every drone) or `{ line, drone }` (that drone only). */
  get breakpoints(): Breakpoint[] {
    return breakpointList(this.view.state);
  }

  /** The breakpoint lines, whatever their drone filter. */
  get breakpointLines(): number[] {
    return this.breakpoints.map(breakpointLine);
  }

  setBreakpoints(bps: readonly Breakpoint[]): void {
    const doc = this.view.state.doc;
    const effects: StateEffect<unknown>[] = [clearBreakpointsEffect.of(null)];
    for (const b of normalizeBreakpoints(bps)) {
      const n = breakpointLine(b);
      if (n <= doc.lines) effects.push(breakpointEffect.of({ pos: doc.line(n).from, bp: { drone: breakpointDrone(b) } }));
    }
    this.view.dispatch({ effects });
  }

  /** Toggle the breakpoint on the cursor's line (F9). */
  toggleBreakpointAtCursor(): void {
    toggleBreakpointAt(this.view, this.view.state.selection.main.head);
  }

  /** Open the breakpoint menu for the cursor's line (Shift+F9). */
  openBreakpointMenuAtCursor(): void {
    openBreakpointMenuAtLine(this.view, this.view.state.selection.main.head, this.selectedDrone);
  }

  clearBreakpoints(): void {
    this.view.dispatch({ effects: clearBreakpointsEffect.of(null) });
  }

  /** Highlight the line the debugger is paused at (null clears) and scroll to it. */
  setCurrentLine(line: number | null): void {
    const effects: StateEffect<unknown>[] = [currentLineEffect.of(line)];
    if (line !== null && line >= 1 && line <= this.view.state.doc.lines) {
      effects.push(EditorView.scrollIntoView(this.view.state.doc.line(line).from, { y: "center" }));
    }
    this.view.dispatch({ effects });
  }

  /** Faintly highlight where the selected drone's last step() ended (null clears). No scrolling. */
  setLastLine(line: number | null): void {
    this.view.dispatch({ effects: lastLineEffect.of(line) });
  }

  /** Move the cursor to a line, scroll it into view and focus the editor. */
  gotoLine(line: number): void {
    const doc = this.view.state.doc;
    const l = doc.line(Math.max(1, Math.min(doc.lines, line)));
    this.view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: "center" }) });
    this.view.focus();
  }

  /** Show aggregated drone errors as inline diagnostics (with the live load check). */
  setErrors(groups: ErrorGroup[], onSelectDrone: (id: number) => void): void {
    this.runErrors = { groups, onSelectDrone };
    this.view.dispatch({ effects: runErrorsEffect.of(null) }); // schedules a lint pass...
    forceLinting(this.view); // ...and runs it now
  }

  focus(): void {
    this.view.focus();
  }
}
