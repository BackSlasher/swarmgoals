// The Lua code editor: CodeMirror 6 with Lua highlighting, a breakpoint
// gutter, the debugger's current-line highlight and drone-error diagnostics.

import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { StreamLanguage, syntaxTree } from "@codemirror/language";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { type Diagnostic, lintGutter, setDiagnostics } from "@codemirror/lint";
import { EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutter, hoverTooltip } from "@codemirror/view";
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

const pageTheme = EditorView.theme(
  {
    "&": { height: "100%", fontSize: "12.5px", backgroundColor: "#010409" },
    ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "1.45" },
    ".cm-gutters": { backgroundColor: "#0d1117", borderRight: "1px solid #30363d", color: "#6e7681" },
    ".cm-activeLineGutter": { backgroundColor: "#161b22" },
    ".cm-activeLine": { backgroundColor: "#ffffff08" },
    ".cm-bp-gutter": { width: "16px", cursor: "pointer" },
    ".cm-bp-gutter .cm-gutterElement": { padding: "0 2px", textAlign: "center" },
    ".cm-bp-gutter .cm-gutterElement:hover": { backgroundColor: "#ff4d4d22" },
    ".cm-bp-dot": { color: "#f85149", fontSize: "12px", lineHeight: "1" },
    ".cm-debug-line": { backgroundColor: "#bb800966 !important", outline: "1px solid #d29922" },
    ".cm-lastend-line": { backgroundColor: "#1f6feb1c", boxShadow: "inset 3px 0 0 #3b82f6aa" },
    ".cm-tooltip-lint": { maxWidth: "520px" },
    ".cm-apidoc": { maxWidth: "420px", padding: "6px 8px", fontFamily: "system-ui, sans-serif", fontSize: "12px", lineHeight: "1.4" },
    ".cm-apidoc-sig": { fontFamily: "ui-monospace, monospace", fontWeight: "700", color: "#e6edf3", marginBottom: "3px" },
    ".cm-apidoc-ret": { color: "#7ee787", marginTop: "3px" },
    ".cm-apidoc ul": { margin: "4px 0 0", paddingLeft: "16px", color: "#8b949e" },
    ".cm-diagnosticAction": { backgroundColor: "#21262d", border: "1px solid #30363d", color: "#c9d1d9" },
  },
  { dark: true },
);

// ---------------------------------------------------------------- API

const luaLanguage = StreamLanguage.define(lua);

export interface CodeEditorOptions {
  parent: HTMLElement;
  doc: string;
  onChange?(code: string): void;
  onBreakpointsChange?(lines: number[]): void;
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
          luaLanguage,
          luaLanguage.data.of({ autocomplete: completeApi }),
          apiHover,
          lastLineState,
          EditorState.tabSize.of(2),
          oneDark,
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
        severity: g.kind === "budget" ? "warning" : "error",
        source: g.kind,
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
