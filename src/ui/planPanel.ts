// The dock's Plan tab: the level's plan() data (the show file every drone
// reads), with hover linking to the field and "Copy as JS". The model and the
// JS text come from planView.ts; this file only builds DOM. main.ts mounts the
// element in the Plan tab and hides the tab when there is no plan (hasPlan).
// Styles: src/ui/style/app.css (.lp-plan).
//
// Hover linking: hovering a row reports its cell (records with x, y) and, in
// plan()[id()] levels, its drone through onHover(); main.ts passes that to the
// renderer's highlight. The other way, main.ts reports what is under the
// pointer on the field to hoverField(), which marks the matching rows.

import type { GoalPredicate, LevelConfig } from "../engine/types";
import type { DroneValue } from "../engine/vm";
import { ATLAS_COLS, ATLAS_ROWS, animalAtlas, animalIndex, animalOf, animalsOverride, showAnimals } from "./animals";
import { type FieldHover, formatScalar, highlightFor, type PlanNode, type PlanRow, planModel, planRows, planToJs, rowsForHover } from "./planView";

export interface PlanSource {
  plan: DroneValue | undefined;
  /** plan()[id()] is each drone's own row. */
  idIndexed: boolean;
  /** Show each drone's toy animal next to its row (when the field shows animals). */
  animals: boolean;
}

export interface PlanPanelHooks {
  /** A row is hovered (its cells and drones), or nothing is (null). */
  onHover(h: { cells: { x: number; y: number }[]; drones: number[] } | null): void;
  /** Copy text to the clipboard; resolves true on success. */
  copy(text: string): Promise<boolean>;
}

/** Whether a goal predicate assigns picture cells to drones (anywhere in a sequence). */
function assignsCells(p: GoalPredicate | undefined): boolean {
  if (!p) return false;
  if (p.type === "picture") return p.cells.some((c) => c.drone !== undefined);
  if (p.type === "sequence") return p.keyframes.some((k) => assignsCells(k.predicate));
  return false;
}

/** What the Plan tab shows for a level's (or a sandbox scene's) config. */
export function planSource(config: LevelConfig, idIndexed: boolean): PlanSource {
  return { plan: config.plan, idIndexed, animals: showAnimals(assignsCells(config.goal?.predicate), animalsOverride()) };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...children);
  return e;
}

function code(s: string): HTMLElement {
  return el("code", "", s);
}

let atlasUrl: string | null | undefined;
/** The animal sticker atlas as a data URL (once), for CSS backgrounds. */
function animalUrl(): string | null {
  if (atlasUrl === undefined) {
    try {
      atlasUrl = animalAtlas()?.toDataURL() ?? null;
    } catch {
      atlasUrl = null;
    }
  }
  return atlasUrl;
}

function animalIcon(id: number): HTMLElement {
  const i = animalIndex(id);
  const s = el("span", "lp-plan-animal");
  s.title = `drone ${id}: the ${animalOf(id).name}`;
  const url = animalUrl();
  if (url) {
    s.style.backgroundImage = `url(${url})`;
    s.style.backgroundSize = `${ATLAS_COLS * 100}% ${ATLAS_ROWS * 100}%`;
    s.style.backgroundPosition = `${((i % ATLAS_COLS) / (ATLAS_COLS - 1)) * 100}% ${(Math.floor(i / ATLAS_COLS) / (ATLAS_ROWS - 1)) * 100}%`;
  }
  return s;
}

/** Text for a value inside a table cell. */
function cellText(v: DroneValue | undefined): string {
  if (v === undefined) return "";
  if (v === null || typeof v !== "object") return formatScalar(v);
  return Array.isArray(v) ? `[${v.map((x) => cellText(x)).join(", ")}]` : "{…}";
}

function inlineText(n: Extract<PlanNode, { kind: "scalar" | "values" }>): string {
  return n.kind === "scalar" ? formatScalar(n.value) : `[${n.values.map(formatScalar).join(", ")}]`;
}

export class PlanPanel {
  readonly el = el("div", "lp-plan");
  private readonly bar = el("div", "lp-plan-bar");
  private readonly countEl = el("span", "lp-plan-count");
  private readonly intro = el("p", "lp-plan-intro");
  private readonly copyBtn = el("button", "small lp-plan-copy", "Copy as JS");
  private readonly scroller = el("div", "lp-plan-scroll");
  private rows: PlanRow[] = [];
  private rowIndex = new Map<PlanRow, number>();
  private rowEls: HTMLTableRowElement[] = [];
  private marked: HTMLTableRowElement[] = [];
  private plan: DroneValue | undefined;
  private hoverRow: number | null = null;
  private shown: PlanSource | null = null;

  constructor(private readonly hooks: PlanPanelHooks) {
    this.el.dataset.role = "plan";
    this.bar.append(el("span", "lp-plan-title", "Plan"), this.countEl);
    this.copyBtn.type = "button";
    this.copyBtn.title = "Copy the plan as a JavaScript literal";
    this.copyBtn.onclick = () => void this.copy();
    this.el.append(this.bar, el("div", "lp-plan-head", this.intro, this.copyBtn), this.scroller);
    this.scroller.addEventListener("mouseover", (e) => {
      const tr = (e.target as HTMLElement).closest?.("tr[data-row]") as HTMLTableRowElement | null;
      const i = tr ? Number(tr.dataset.row) : null;
      if (i === this.hoverRow) return;
      this.hoverRow = i;
      this.hooks.onHover(i === null ? null : highlightFor([this.rows[i]!]));
    });
    this.scroller.addEventListener("mouseleave", () => this.leaveRow());
  }

  /** Drop the hovered row's highlight (the tab is being hidden: no mouseleave comes). */
  leaveRow(): void {
    if (this.hoverRow === null) return;
    this.hoverRow = null;
    this.hooks.onHover(null);
  }

  /** True when there is a plan and it is on screen (hover linking from the field is live). */
  get active(): boolean {
    return this.rows.length > 0 && this.el.isConnected && this.el.offsetParent !== null;
  }

  /** Whether the shown level has plan data (else the Plan tab is hidden). */
  get hasPlan(): boolean {
    return !this.el.hidden && this.shown !== null;
  }

  /** Show a level's plan; the element is hidden when there is none. */
  show(src: PlanSource): void {
    const k = this.shown;
    if (k && k.plan === src.plan && k.idIndexed === src.idIndexed && k.animals === src.animals) return;
    this.shown = { ...src };
    this.leaveRow();
    this.marked = [];
    this.plan = src.plan;
    const model = planModel(src.plan, { idIndexed: src.idIndexed });
    this.el.hidden = !model;
    this.rows = planRows(model);
    this.rowIndex = new Map(this.rows.map((r, i) => [r, i]));
    this.rowEls = [];
    if (!model) return this.scroller.replaceChildren();
    this.countEl.textContent = model.kind === "records" ? `${model.rows.length + model.truncated}\u00a0rows` : "";
    // one line: every drone gets this same data from plan() (and, where it holds, which row is yours)
    if (src.idIndexed) this.intro.replaceChildren("Every drone gets this same data from ", code("plan()"), "; in this level ", code("plan()[id()]"), " is your own row.");
    else this.intro.replaceChildren("Every drone gets this same data from ", code("plan()"), ".");
    this.scroller.replaceChildren(this.node(model, src, true));
  }

  /** Rows matching what is under the pointer on the field get marked (and scrolled into view); returns the highlight for the field. */
  hoverField(h: FieldHover | null): { cells: { x: number; y: number }[]; drones: number[] } | null {
    const match = this.active ? rowsForHover(this.rows, h) : [];
    const els = match.map((r) => this.rowEls[this.rowIndex.get(r)!]!).filter(Boolean);
    if (els.length !== this.marked.length || els.some((e, i) => e !== this.marked[i])) {
      for (const e of this.marked) e.classList.remove("hl");
      for (const e of els) e.classList.add("hl");
      this.marked = els;
      if (els[0]) this.reveal(els[0]);
    }
    return highlightFor(match);
  }

  /** Scroll the plan's own scroller (never the page) so `row` is visible. */
  private reveal(row: HTMLElement): void {
    const s = this.scroller;
    const top = row.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop;
    const head = (s.querySelector("thead") as HTMLElement | null)?.offsetHeight ?? 0;
    if (top - head < s.scrollTop) s.scrollTop = top - head;
    else if (top + row.offsetHeight > s.scrollTop + s.clientHeight) s.scrollTop = top + row.offsetHeight - s.clientHeight;
  }

  private async copy(): Promise<void> {
    if (this.plan === undefined) return;
    const ok = await this.hooks.copy(planToJs(this.plan));
    this.copyBtn.textContent = ok ? "Copied ✓" : "Copy failed";
    setTimeout(() => (this.copyBtn.textContent = "Copy as JS"), 1600);
  }

  private node(n: PlanNode, src: PlanSource, top: boolean): Node {
    switch (n.kind) {
      case "scalar":
      case "values":
        return el("div", "lp-plan-scalar", inlineText(n));
      case "records":
        return this.table(n, src.animals && src.idIndexed && top);
      case "map": {
        // scalar entries as key-value rows; nested arrays and objects under their JS path
        const out = el("div", "lp-plan-map");
        let kv: HTMLTableElement | null = null;
        for (const e of n.entries) {
          if (e.node.kind === "scalar" || e.node.kind === "values") {
            if (!kv) out.append((kv = el("table", "lp-plan-kv")));
            kv.append(el("tr", "", el("th", "", e.key), el("td", "", inlineText(e.node))));
            continue;
          }
          kv = null;
          // a table's path sticks above its sticky header while the table scrolls by (which frame is this?)
          const cls = e.node.kind === "records" ? "lp-plan-sub lp-plan-sub-table" : "lp-plan-sub";
          out.append(el("div", cls, el("div", "lp-plan-key", code(e.node.path)), this.node(e.node, src, false)));
        }
        if (n.truncated) out.append(el("div", "lp-plan-more", `… ${n.truncated} more (Copy as JS has everything)`));
        return out;
      }
    }
  }

  private table(n: Extract<PlanNode, { kind: "records" }>, animals: boolean): HTMLElement {
    const colourCols = new Set(["r", "g", "b", "color", "colour"]);
    // the swatch goes right after the last colour column (or at the end)
    let swatchAfter = -1;
    n.columns.forEach((c, i) => colourCols.has(c) && (swatchAfter = i));
    const head = el("tr", "", el("th", "lp-plan-idx", "#"));
    n.columns.forEach((c, i) => {
      head.append(el("th", "", c));
      if (n.colour && i === swatchAfter) head.append(el("th", "lp-plan-sw", ""));
    });
    if (n.colour && swatchAfter < 0) head.append(el("th", "lp-plan-sw", ""));
    const body = el("tbody", "");
    for (const r of n.rows) {
      const idx = el("td", "lp-plan-idx");
      if (animals && r.drone !== null) idx.append(animalIcon(r.drone));
      idx.append(String(r.index));
      const tr = el("tr", "", idx);
      tr.title = r.drone !== null ? `${r.path}: drone ${r.drone}'s row` : r.path;
      const swatch = () => {
        const td = el("td", "lp-plan-sw");
        if (r.colour) {
          const s = el("span", "lp-plan-swatch");
          s.style.background = `rgb(${r.colour.map((c) => Math.max(0, Math.min(255, Math.round(c)))).join(",")})`;
          td.append(s);
        }
        return td;
      };
      n.columns.forEach((c, i) => {
        const v = r.values[c];
        tr.append(el("td", typeof v === "number" ? "num" : "", cellText(v)));
        if (n.colour && i === swatchAfter) tr.append(swatch());
      });
      if (n.colour && swatchAfter < 0) tr.append(swatch());
      const k = this.rowIndex.get(r)!;
      if (r.cell || r.drone !== null) {
        tr.dataset.row = String(k);
        tr.className = "linked";
      }
      this.rowEls[k] = tr;
      body.append(tr);
    }
    const t = el("table", "lp-plan-table", el("thead", "", head), body);
    if (!n.truncated) return t;
    return el("div", "", t, el("div", "lp-plan-more", `… ${n.truncated} more rows (Copy as JS has everything)`));
  }
}
