// Level select, briefing, Submit and results panel. Plain DOM, no framework.
// main.ts owns the worker(s) and the editor; this panel only renders and calls back.

import { SCORE_KEYS, SCORE_LABELS, type Scores } from "../engine/scoring";
import type { Level } from "../levels/schema";
import type { LevelProgress, ProgressMap } from "../levels/progress";
import type { TestResult, VerifyReport } from "../verify/verify";

export interface LevelPanelHooks {
  onSelect(level: Level): void;
  onSubmit(level: Level): void;
  onResetCode(level: Level): void;
  /** Load test case `index` of the active level into the live view (e.g. a failed one from the results). */
  onLoadTest(index: number): void;
}

const STYLE = `
.lp { display: flex; flex-direction: column; gap: 8px; }
.lp .lp-list { display: flex; flex-direction: column; gap: 2px; }
.lp .lp-section { color: #8b949e; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; margin-top: 2px; }
.lp .lp-item { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; text-align: left; padding: 4px 8px; }
.lp .lp-item.active { border-color: #58a6ff; background: #1f2a3a; }
.lp .lp-item small { grid-column: 1 / -1; color: #8b949e; font: 11px monospace; }
.lp .lp-item small:empty { display: none; }
.lp .lp-solved { color: #56d364; } .lp .lp-unsolved { color: #8b949e; }
.lp .lp-brief { line-height: 1.45; }
.lp .lp-brief p { margin: 0 0 6px; }
.lp .lp-brief ul { margin: 4px 0; padding-left: 18px; color: #8b949e; }
.lp .lp-title { font-size: 14px; font-weight: 700; } .lp .lp-client { color: #8b949e; }
.lp .lp-draft { color: #f0b72f; font-size: 11px; }
.lp .lp-goal { color: #c9d1d9; font-weight: 600; }
.lp table { border-collapse: collapse; font: 12px monospace; width: 100%; }
.lp td, .lp th { padding: 1px 6px 1px 0; text-align: left; vertical-align: top; }
.lp .lp-pass { color: #56d364; } .lp .lp-fail { color: #ff6b6b; }
.lp .lp-verdict { font-weight: 700; font-size: 14px; }
.lp .lp-hist { color: #8b949e; font-style: italic; }
.lp .lp-actions, .lp .sb-actions, .lp .sb-form { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.lp .sb-actions { padding: 2px 0 4px 8px; } .lp .sb-form { padding: 2px 0 4px 0; } .lp .sb-form input { flex: 1; min-width: 80px; }
.lp .lp-tests { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; } .lp .lp-tests > span:first-child { color: #8b949e; }
.lp tr.lp-load { cursor: pointer; } .lp tr.lp-load:hover td { background: #161b22; text-decoration: underline; }
`;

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
  solved: boolean;
  active: boolean;
  best: string;
}

/** What the level list shows (pure, for tests). */
export function levelListModel(levels: readonly Level[], progress: ProgressMap, activeId: string | null): LevelListItem[] {
  return levels.map((l) => {
    const p: LevelProgress | undefined = progress[l.id];
    return { id: l.id, label: `${l.act}-${l.order}  ${l.title}`, solved: !!p?.solved, active: l.id === activeId, best: p?.best ? `best: ${scoreLine(p.best)}` : "" };
  });
}

/** The first level not solved yet (or the first level). */
export function firstUnsolved(levels: readonly Level[], progress: ProgressMap): Level | undefined {
  return levels.find((l) => !progress[l.id]?.solved) ?? levels[0];
}

export class LevelPanel {
  private active: Level | null = null;
  private progress: ProgressMap = {};
  private readonly briefEl = el("div", { className: "lp-brief" });
  /** Test selector; main.ts renders the buttons into it. */
  readonly testsEl = el("span", { className: "seg" });
  private readonly testsRow = el("div", { className: "lp-tests" }, el("span", { textContent: "Test" }), this.testsEl);
  private readonly resultsEl = el("div");
  private readonly submitBtn = el("button", { textContent: "Submit (all tests)", title: "Run your code on every test case and score it" });
  private readonly resetBtn = el("button", { textContent: "Reset to starter code" });
  private busy = false;

  constructor(
    private readonly listRoot: HTMLElement,
    private readonly root: HTMLElement,
    private readonly levels: readonly Level[],
    private readonly hooks: LevelPanelHooks,
  ) {
    document.head.append(el("style", { textContent: STYLE }));
    listRoot.classList.add("lp");
    root.classList.add("lp");
    this.submitBtn.dataset.role = "submit";
    this.submitBtn.onclick = () => this.active && !this.busy && this.hooks.onSubmit(this.active);
    this.resetBtn.onclick = () => this.active && this.hooks.onResetCode(this.active);
    this.resultsEl.dataset.role = "results";
    root.append(this.briefEl, this.testsRow, el("div", { className: "lp-actions" }, this.submitBtn, this.resetBtn), this.resultsEl);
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
    if (this.active !== level) this.resultsEl.replaceChildren();
    this.active = level;
    this.renderList();
    this.renderBriefing();
  }

  get current(): Level | null {
    return this.active;
  }

  get isBusy(): boolean {
    return this.busy;
  }

  private renderList(): void {
    const items = levelListModel(this.levels, this.progress, this.active?.id ?? null).map((m, i) => {
      const b = el(
        "button",
        { className: "lp-item" + (m.active ? " active" : "") },
        el("span", { textContent: m.label }),
        el("span", { className: m.solved ? "lp-solved" : "lp-unsolved", textContent: m.solved ? "✓ solved" : "unsolved" }),
        el("small", { textContent: m.best }),
      );
      b.dataset.level = m.id;
      b.onclick = () => this.select(this.levels[i]!);
      return b;
    });
    this.listRoot.replaceChildren(el("div", { className: "lp-list" }, ...items));
  }

  private renderBriefing(): void {
    const l = this.active;
    if (!l) return this.briefEl.replaceChildren();
    const parts: Node[] = [el("div", {}, el("span", { className: "lp-title", textContent: l.title }), el("div", { className: "lp-client", textContent: `for ${l.client}` }))];
    if (l.meta.draft) parts.push(el("div", { className: "lp-draft", textContent: `DRAFT: ${l.meta.note ?? "content awaiting review"}` }));
    for (const para of l.briefing.split(/\n\s*\n/)) parts.push(el("p", { textContent: para }));
    parts.push(el("p", { className: "lp-goal", textContent: `Goal: ${l.goal}` }));
    if (l.hints?.length) parts.push(el("ul", {}, ...l.hints.map((h) => el("li", { textContent: h }))));
    parts.push(
      el("div", {
        className: "lp-hist",
        textContent: `${l.config.droneCount} drones, time limit ${l.config.maxTicks} ticks, ${l.config.vm.instructionBudget.toLocaleString("en")} instructions per tick, ${Math.round(l.config.vm.memoryCap / 1024)} KiB memory, ${l.tests.length} test${l.tests.length === 1 ? "" : "s"}.`,
      }),
    );
    this.briefEl.replaceChildren(...parts);
  }

  /** Submission started. */
  verifying(total: number, why?: string): void {
    this.busy = true;
    this.submitBtn.disabled = true;
    this.resultsEl.replaceChildren(el("div", { className: "lp-hist", textContent: `${why ? `${why} ` : ""}Verifying ${total} test${total === 1 ? "" : "s"}...` }));
  }

  progressTest(r: TestResult, index: number, total: number): void {
    this.resultsEl.append(el("div", { className: r.passed ? "lp-pass" : "lp-fail", textContent: `${r.name} (${index + 1}/${total}): ${r.passed ? "pass" : "FAIL"}` }));
  }

  verifyFailed(message: string): void {
    this.busy = false;
    this.submitBtn.disabled = false;
    this.resultsEl.replaceChildren(el("div", { className: "lp-fail", textContent: `Verification failed to run: ${message}` }));
  }

  /** Show a finished report. `best` is the stored best after recording this report. */
  showResults(report: VerifyReport, best: Scores | null, improved: (keyof Scores)[]): void {
    this.busy = false;
    this.submitBtn.disabled = false;
    const failed = report.tests.filter((t) => !t.passed).length;
    const head = el("div", { className: `lp-verdict ${report.passed ? "lp-pass" : "lp-fail"}`, textContent: report.passed ? "Solved! Every test passes." : `Not solved: ${failed} of ${report.tests.length} test${report.tests.length === 1 ? "" : "s"} failed. Click a failed test to load it.` });
    head.dataset.role = "verdict";
    const testsTable = el(
      "table",
      {},
      el("tr", {}, el("th", { textContent: "test" }), el("th", { textContent: "result" })),
      ...report.tests.map((t, i) => {
        const row = el("tr", {}, el("td", { textContent: t.label ? `${t.name} (${t.label})` : t.name }), el("td", { className: t.passed ? "lp-pass" : "lp-fail", textContent: t.reason }));
        row.dataset.role = "test-result";
        if (!t.passed) {
          row.className = "lp-load";
          row.title = `Load ${t.name} into the live view`;
          row.onclick = () => this.hooks.onLoadTest(i);
        }
        return row;
      }),
    );
    const rows = SCORE_KEYS.map((k) =>
      el(
        "tr",
        {},
        el("td", { textContent: SCORE_LABELS[k] }),
        el("td", { textContent: report.scores ? String(report.scores[k]) : k === "codeSize" ? String(report.codeSize) : "-" }),
        el("td", { textContent: best ? `best ${best[k]}${improved.includes(k) ? " (new best)" : ""}` : "" }),
      ),
    );
    const scores = el("table", {}, ...rows);
    const hist = el("div", { className: "lp-hist", textContent: "Histograms against other players: coming later." });
    this.resultsEl.replaceChildren(head, testsTable, el("div", { textContent: " " }), scores, hist);
    this.renderList();
  }
}

export { scoreLine };
