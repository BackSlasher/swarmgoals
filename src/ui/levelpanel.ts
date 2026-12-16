// Level select and the Brief. Plain DOM, no framework. (Results, the test
// chips and "Reset to starter code" live elsewhere: resultsPanel.ts, main.ts.)
// main.ts owns the worker(s) and the editor; this panel only renders and calls back.
// Styles: src/ui/style/app.css (.lp).

import { SCORE_KEYS, SCORE_LABELS, type Scores } from "../engine/scoring";
import type { Level } from "../levels/schema";
import type { LevelProgress, ProgressMap } from "../levels/progress";
import type { GoalPredicate } from "../engine/types";
import { animalsOverride, showAnimals } from "./animals";
import { PlanPanel, type PlanPanelHooks } from "./planPanel";
import { appStore, type JsonStore } from "../storage";

export const NUDGES_KEY = "swarmgoals.nudges.v1";

/** How many of each level's nudges the player has revealed (at least 1 is always shown). */
export class NudgeStore {
  constructor(private readonly store: JsonStore = appStore()) {}

  private all(): Record<string, number> {
    const raw = this.store.get<Record<string, unknown>>(NUDGES_KEY);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, number>) : {};
  }

  shown(levelId: string, total: number): number {
    const n = this.all()[levelId];
    return Math.max(1, Math.min(total, typeof n === "number" && Number.isInteger(n) ? n : 1));
  }

  setShown(levelId: string, n: number): void {
    this.store.set(NUDGES_KEY, { ...this.all(), [levelId]: n });
  }
}

/** Text with `code` spans, as DOM nodes. */
function withCode(text: string): (Node | string)[] {
  return text.split("`").map((part, i) => (i % 2 ? el("code", { textContent: part }) : part));
}

export interface LevelPanelHooks {
  onSelect(level: Level): void;
  /** The Plan section (hover linking, open state, clipboard). */
  plan: PlanPanelHooks;
  /** Whether the Plan section starts open. */
  planOpen?: boolean;
  /** Where revealed nudges are remembered (default: the app store). */
  store?: JsonStore;
}

/** Whether a goal predicate assigns picture cells to drones (anywhere in a sequence). */
function assignsCells(p: GoalPredicate | undefined): boolean {
  if (!p) return false;
  if (p.type === "picture") return p.cells.some((c) => c.drone !== undefined);
  if (p.type === "sequence") return p.keyframes.some((k) => assignsCells(k.predicate));
  return false;
}


function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

function scoreLine(s: Scores | null): string {
  if (!s) return "no score yet";
  return `${s.codeSize} tok  ${s.ticks} ticks  ${s.drones} drones  ${s.energy} energy`;
}

export interface LevelListItem {
  id: string;
  label: string;
  /** "1-2" and the title, shown separately. */
  num: string;
  title: string;
  solved: boolean;
  active: boolean;
  best: string;
}

/** What the level list shows (pure, for tests). */
export function levelListModel(levels: readonly Level[], progress: ProgressMap, activeId: string | null): LevelListItem[] {
  return levels.map((l) => {
    const p: LevelProgress | undefined = progress[l.id];
    return { id: l.id, label: `${l.act}-${l.order}  ${l.title}`, num: `${l.act}-${l.order}`, title: l.title, solved: !!p?.solved, active: l.id === activeId, best: p?.best ? `best: ${scoreLine(p.best)}` : "" };
  });
}

/** The first level not solved yet (or the first level). */
/** The campaign's acts (docs/design.md section 3). */
export const ACT_NAMES: Record<number, string> = { 1: "Light shows", 2: "Warehouse", 3: "Capture the flag" };

export function firstUnsolved(levels: readonly Level[], progress: ProgressMap): Level | undefined {
  return levels.find((l) => !progress[l.id]?.solved) ?? levels[0];
}

export class LevelPanel {
  private active: Level | null = null;
  private progress: ProgressMap = {};
  private readonly briefEl = el("div", { className: "lp-brief" });
  private readonly nudges: NudgeStore;
  /** The level's plan() data, under the goal. */
  readonly plan: PlanPanel;

  constructor(
    private readonly listRoot: HTMLElement,
    private readonly root: HTMLElement,
    private readonly levels: readonly Level[],
    private readonly hooks: LevelPanelHooks,
  ) {
    this.plan = new PlanPanel(hooks.plan, hooks.planOpen ?? true);
    this.nudges = new NudgeStore(hooks.store);
    listRoot.classList.add("lp");
    root.classList.add("lp");
    root.append(this.briefEl);
    this.renderList();
    this.renderBriefing();
  }

  setProgress(p: ProgressMap): void {
    this.progress = p;
    this.renderList();
  }

  /** Select a level and notify main. */
  select(level: Level): void {
    this.show(level);
    this.hooks.onSelect(level);
  }

  /** Show a level without notifying main. */
  show(level: Level): void {
    this.active = level;
    this.renderList();
    this.renderBriefing();
  }

  get current(): Level | null {
    return this.active;
  }

  private renderList(): void {
    const model = levelListModel(this.levels, this.progress, this.active?.id ?? null);
    const items = model.map((m, i) => {
      const b = el(
        "button",
        { className: "lp-item" + (m.active ? " active" : "") },
        el("span", {}, el("span", { className: "lp-num", textContent: m.num }), m.title),
        el("span", { className: m.solved ? "lp-solved" : "lp-unsolved", textContent: m.solved ? "✓ solved" : "unsolved" }),
        el("small", { textContent: m.best }),
      );
      b.dataset.level = m.id;
      b.onclick = () => this.select(this.levels[i]!);
      return b;
    });
    // One heading and list per act: "Act 1 · Light shows   1 of 6 solved".
    const parts: Node[] = [];
    for (const act of [...new Set(this.levels.map((l) => l.act))]) {
      const idx = this.levels.flatMap((l, i) => (l.act === act ? [i] : []));
      const solved = idx.filter((i) => model[i]!.solved).length;
      parts.push(
        el("div", { className: "lp-section picker-act" }, `Act ${act}${ACT_NAMES[act] ? ` · ${ACT_NAMES[act]}` : ""}`, el("span", { textContent: `${solved} of ${idx.length} solved` })),
        el("div", { className: "lp-list" }, ...idx.map((i) => items[i]!)),
      );
    }
    this.listRoot.replaceChildren(...parts);
  }

  private renderBriefing(): void {
    const l = this.active;
    if (!l) return this.briefEl.replaceChildren();
    const parts: Node[] = [el("div", { className: "lp-client" }, "Job for ", el("b", { textContent: l.client })), el("h3", { className: "lp-title", textContent: l.title })];
    if (l.meta.draft) parts.push(el("div", { className: "lp-draft", textContent: `DRAFT: ${l.meta.note ?? "content awaiting review"}` }));
    for (const para of l.briefing.split(/\n\s*\n/)) parts.push(el("p", { textContent: para }));
    parts.push(el("p", { className: "lp-goal" }, el("b", { textContent: "Goal" }), " ", l.goal));
    if (l.nudges?.length) parts.push(this.nudgeBox(l));
    if (l.config.plan !== undefined) parts.push(this.plan.el);
    this.plan.show({
      plan: l.config.plan,
      idIndexed: l.planIndex === "id",
      animals: showAnimals(l.config.droneCount, assignsCells(l.config.goal?.predicate), animalsOverride()),
    });
    if (l.hints?.length) parts.push(el("div", { className: "lp-notes-head", textContent: "Notes" }), el("ul", {}, ...l.hints.map((h) => el("li", {}, ...withCode(h)))));
    parts.push(
      el("div", {
        className: "lp-hist",
        textContent: `${l.config.droneCount} drones, time limit ${l.config.maxTicks} ticks, ${l.config.vm.instructionBudget.toLocaleString("en")} instructions per tick, ${Math.round(l.config.vm.memoryCap / 1024)} KiB memory, ${l.tests.length} test${l.tests.length === 1 ? "" : "s"}.`,
      }),
    );
    this.briefEl.replaceChildren(...parts);
  }

  /** "How to proceed": the first nudge, and a button that reveals the next. */
  private nudgeBox(l: Level): HTMLElement {
    const all = l.nudges!;
    const box = el("div", { className: "lp-nudge" });
    box.dataset.role = "nudges";
    const render = (): void => {
      const n = this.nudges.shown(l.id, all.length);
      const items = all.slice(0, n).map((t, i) => {
        const li = el("li", {}, ...withCode(t));
        if (i === n - 1 && n > 1) li.className = "lp-nudge-new";
        return li;
      });
      const head = el("div", { className: "lp-nudge-head" }, el("b", { textContent: "How to proceed" }), el("span", { textContent: all.length > 1 ? `hint ${n} of ${all.length}` : "" }));
      const kids: Node[] = [head, el("ol", {}, ...items)];
      if (n < all.length) {
        const more = el("button", { className: "small lp-nudge-more", textContent: n === all.length - 1 ? "Still stuck? Show the last hint" : "Still stuck? Show another hint" });
        more.dataset.role = "nudge-more";
        more.onclick = () => {
          this.nudges.setShown(l.id, n + 1);
          render();
        };
        kids.push(more);
      }
      box.replaceChildren(...kids);
    };
    render();
    return box;
  }
}

/** The solved toast's body: "<level>: every test passes." (+ a "new best" badge), then the score pills; new bests are marked in words too. */
export function solvedBody(levelTitle: string, s: Scores | null, improved: readonly (keyof Scores)[] = []): HTMLElement {
  const units: Record<keyof Scores, string> = { codeSize: "tok", ticks: "ticks", drones: "drones", energy: "energy" };
  const sub = el("div", { className: "score-sub" }, `${levelTitle}: every test passes.`);
  if (improved.length) sub.append(el("span", { className: "best-badge", title: `New best: ${improved.map((k) => SCORE_LABELS[k]).join(", ")}`, textContent: `new best ×${improved.length}` }));
  if (!s) return el("div", {}, sub);
  const pills = SCORE_KEYS.map((k) => {
    const best = improved.includes(k);
    return el("span", { className: `score-pill${best ? " best" : ""}`, title: `${SCORE_LABELS[k]}${best ? " (new best)" : ""}` }, el("b", { textContent: String(s[k]) }), units[k]);
  });
  return el("div", {}, sub, el("div", { className: "score-pills" }, ...pills));
}

export { scoreLine };
