// The Lua code editor: CodeMirror 6 with Lua highlighting, a breakpoint
// gutter, the debugger's current-line highlight and drone-error diagnostics.

import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { HighlightStyle, StreamLanguage, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { javascript } from "@codemirror/legacy-modes/mode/javascript";
import { type Diagnostic, lintGutter, setDiagnostics } from "@codemirror/lint";
import { EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutter, hoverTooltip, MatchDecorator, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { basicSetup } from "codemirror";
import { API_DOCS, type ApiDoc, apiDoc, apiNameAt } from "./apiDocs";
import type { ErrorGroup } from "./diagnostics";

// ---------------------------------------------------------------- breakpoints

const breakpointEffect = StateEffect.define<{ pos: number; on: boolean }>({
  map: (v, mapping) => ({ pos: mapping.mapPos(v.pos), on: v.on }),
});
const clearBreakpointsEffect = StateEffect.define<null>();

class BreakpointMarker extends GutterMarker {
  override toDOM() {
    const el = document.createElement("span");
    el.className = "cm-bp-dot";
    el.textContent = "●";
    return el;
  }
}
const breakpointMarker = new BreakpointMarker();

const breakpointState = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(clearBreakpointsEffect)) set = RangeSet.empty;
      else if (e.is(breakpointEffect)) {
        const pos = e.value.pos;
        set = e.value.on ? set.update({ add: [breakpointMarker.range(pos)], sort: true }) : set.update({ filter: (from) => from !== pos });
      }
    }
    return set;
  },
});

function hasBreakpoint(state: EditorState, lineStart: number): boolean {
  let found = false;
  state.field(breakpointState).between(lineStart, lineStart, () => {
    found = true;
  });
  return found;
}

function toggleBreakpointAt(view: EditorView, pos: number): void {
  const line = view.state.doc.lineAt(pos);
  view.dispatch({ effects: breakpointEffect.of({ pos: line.from, on: !hasBreakpoint(view.state, line.from) }) });
}

/** 1-based line numbers with a breakpoint, ascending and unique. */
function breakpointLines(state: EditorState): number[] {
  const lines = new Set<number>();
  const iter = state.field(breakpointState).iter();
  for (; iter.value; iter.next()) lines.add(state.doc.lineAt(iter.from).number);
  return [...lines].sort((a, b) => a - b);
}

const breakpointGutter = [
  breakpointState,
  gutter({
    class: "cm-bp-gutter",
    markers: (v) => v.state.field(breakpointState),
    initialSpacer: () => breakpointMarker,
    domEventHandlers: {
      mousedown(view, line) {
        toggleBreakpointAt(view, line.from);
        return true;
      },
    },
  }),
];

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
    for (const n of d.notes) ul.appendChild(Object.assign(document.createElement("li"), { textContent: n }));
    root.appendChild(ul);
  }
  return root;
}

/** True if `pos` is inside a comment or string token. */
function inCommentOrString(state: EditorState, pos: number): boolean {
  const name = syntaxTree(state).resolveInner(pos, 1).name;
  return /comment|string/i.test(name);
}

const apiHover = hoverTooltip((view, pos) => {
  const line = view.state.doc.lineAt(pos);
  const hit = apiNameAt(line.text, pos - line.from);
  if (!hit || inCommentOrString(view.state, pos)) return null;
  const d = apiDoc(hit.name)!;
  return { pos: line.from + hit.from, end: line.from + hit.to, above: true, create: () => ({ dom: docDom(d) }) };
});

function completeApi(ctx: CompletionContext): CompletionResult | null {
  const word = ctx.matchBefore(/[\w.]*/);
  if (!word || (word.from === word.to && !ctx.explicit)) return null;
  if (inCommentOrString(ctx.state, ctx.pos)) return null;
  const before = word.from > 0 ? ctx.state.sliceDoc(word.from - 1, word.from) : "";
  if (before === ":" || (before === "." && !word.text.startsWith("math"))) return null;
  return {
    from: word.from,
    options: API_DOCS.map((d) => ({
      label: d.name,
      type: "function",
      detail: d.signature,
      info: () => docDom(d),
      apply: d.apply ?? d.name,
      boost: 10,
    })),
    validFor: /^[\w.]*$/,
  };
}

// ---------------------------------------------------------------- theme
// Colours and fonts are the theme's CSS custom properties (--code-*, --font-*,
// see src/ui/theme/), so switching themes needs no editor reconfiguration.

const v = (name: string) => `var(--${name})`;

const highlight = HighlightStyle.define([
  { tag: t.keyword, color: v("code-keyword"), fontWeight: "700" },
  { tag: [t.number, t.bool, t.null], color: v("code-number") },
  { tag: [t.string, t.special(t.string)], color: v("code-string") },
  { tag: [t.comment, t.lineComment, t.blockComment], color: v("code-comment") },
  { tag: t.standard(t.variableName), color: v("code-builtin") },
  { tag: t.variableName, color: v("code-text") },
  { tag: [t.operator, t.punctuation, t.bracket], color: v("code-punctuation") },
]);

/** Lua keywords: never coloured as calls even when followed by "(". */
const LUA_KEYWORDS = new Set(["and", "break", "do", "else", "elseif", "end", "false", "for", "function", "goto", "if", "in", "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while"]);
const callMark = Decoration.mark({ class: "cm-call" });
/** Names followed by "(" are calls (move, light, plan, math.floor): the mockup's "function" colour. */
const callMatcher = new MatchDecorator({
  regexp: /\b[A-Za-z_][\w.]*(?=\s*\()/g,
  decorate: (add, from, to, match, view) => {
    if (LUA_KEYWORDS.has(match[0]) || inCommentOrString(view.state, from)) return;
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
    ".cm-bp-gutter": { width: "18px", cursor: "pointer" },
    ".cm-bp-gutter .cm-gutterElement": { padding: "0 2px 0 6px", textAlign: "center" },
    ".cm-bp-gutter .cm-gutterElement:hover": { backgroundColor: "color-mix(in srgb, var(--code-breakpoint) 18%, transparent)", borderRadius: "0 6px 6px 0" },
    ".cm-bp-dot": { color: v("code-breakpoint"), fontSize: "12px", lineHeight: "1", textShadow: `0 0 8px ${v("code-breakpoint")}` },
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
    ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: v("font-mono"), fontSize: "12.5px", maxHeight: "15em", padding: "4px" },
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "2px 10px 2px 6px", borderRadius: "8px", lineHeight: "20px" },
    ".cm-tooltip-autocomplete ul li[aria-selected]": { background: "color-mix(in srgb, var(--accent2) 22%, transparent)", color: v("text") },
    ".cm-completionIcon": { color: v("code-function"), opacity: "1", width: "1.1em", paddingRight: "8px" },
    ".cm-completionIcon-function:after": { content: "'ƒ'", fontStyle: "normal" },
    ".cm-completionLabel": { color: v("code-function") },
    ".cm-completionMatchedText": { textDecoration: "none", color: v("accent3"), fontWeight: "700" },
    ".cm-completionDetail": { color: v("muted"), fontStyle: "normal", marginLeft: "10px" },
    ".cm-tooltip.cm-completionInfo": { padding: "0", marginLeft: "4px" },
    ".cm-apidoc": { maxWidth: "420px", padding: "8px 12px", fontFamily: v("font-ui"), fontSize: "12.5px", lineHeight: "1.45", color: v("text") },
    ".cm-apidoc-sig": { fontFamily: v("font-mono"), fontWeight: "700", color: v("code-function"), marginBottom: "4px" },
    ".cm-apidoc-ret": { color: v("success"), marginTop: "4px" },
    ".cm-apidoc ul": { margin: "4px 0 0", paddingLeft: "16px", color: v("muted") },
    ".cm-panels": { backgroundColor: v("surface"), color: v("text"), borderColor: v("line") },
    ".cm-panels input, .cm-panels button": { fontSize: "12px" },
  },
  { dark: true },
);

// ---------------------------------------------------------------- API

const luaLanguage = StreamLanguage.define(lua);
/** Drone JS subset spike (?lang=js). */
const jsLanguage = StreamLanguage.define(javascript);

export interface CodeEditorOptions {
  parent: HTMLElement;
  doc: string;
  onChange?(code: string): void;
  onBreakpointsChange?(lines: number[]): void;
  /** Highlighting: Lua (default) or JavaScript (the drone JS subset spike). */
  language?: "lua" | "js";
}

export class CodeEditor {
  readonly view: EditorView;
  private lastBreakpoints = "";

  constructor(opts: CodeEditorOptions) {
    const notify = EditorView.updateListener.of((u) => {
      if (u.docChanged) opts.onChange?.(u.state.doc.toString());
      const bps = breakpointLines(u.state);
      const key = bps.join(",");
      if (key !== this.lastBreakpoints) {
        this.lastBreakpoints = key;
        opts.onBreakpointsChange?.(bps);
      }
    });
    this.view = new EditorView({
      parent: opts.parent,
      state: EditorState.create({
        doc: opts.doc,
        extensions: [
          breakpointGutter,
          basicSetup,
          lintGutter(),
          opts.language === "js" ? jsLanguage : luaLanguage,
          (opts.language === "js" ? jsLanguage : luaLanguage).data.of({ autocomplete: completeApi }),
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

  /** Replace the whole document (clears breakpoints, diagnostics and the debug line). */
  setCode(code: string, breakpoints: number[] = []): void {
    this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: code }, effects: [clearBreakpointsEffect.of(null), currentLineEffect.of(null), lastLineEffect.of(null)] });
    this.view.dispatch(setDiagnostics(this.view.state, []));
    this.setBreakpoints(breakpoints);
  }

  get breakpoints(): number[] {
    return breakpointLines(this.view.state);
  }

  setBreakpoints(lines: number[]): void {
    const doc = this.view.state.doc;
    const effects: StateEffect<unknown>[] = [clearBreakpointsEffect.of(null)];
    for (const n of lines) if (n >= 1 && n <= doc.lines) effects.push(breakpointEffect.of({ pos: doc.line(n).from, on: true }));
    this.view.dispatch({ effects });
  }

  /** Toggle the breakpoint on the cursor's line (F9). */
  toggleBreakpointAtCursor(): void {
    toggleBreakpointAt(this.view, this.view.state.selection.main.head);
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

  /** Show aggregated drone errors as inline diagnostics. */
  setErrors(groups: ErrorGroup[], onSelectDrone: (id: number) => void): void {
    const doc = this.view.state.doc;
    const diagnostics: Diagnostic[] = [];
    for (const g of groups) {
      const line = doc.line(g.line !== null && g.line >= 1 && g.line <= doc.lines ? g.line : 1);
      diagnostics.push({
        from: line.from,
        to: Math.max(line.from, line.to),
        severity: g.kind === "budget" || g.kind === "override" ? "warning" : "error",
        source: g.kind === "override" ? "replaced move" : g.kind,
        message: `${g.droneIds.length} drone${g.droneIds.length === 1 ? "" : "s"}: ${g.message}${g.line === null ? " (no line)" : ""} — last at tick ${g.lastTick}`,
        actions: g.droneIds.slice(0, 4).map((id) => ({ name: `drone #${id}`, apply: () => onSelectDrone(id) })),
      });
    }
    this.view.dispatch(setDiagnostics(this.view.state, diagnostics));
  }

  focus(): void {
    this.view.focus();
  }
}
