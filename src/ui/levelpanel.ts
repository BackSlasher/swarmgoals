// Level select, briefing, Submit and results panel. Plain DOM, no framework.
// main.ts owns the worker(s) and the editor; this panel only renders and calls back.

import { SCORE_KEYS, SCORE_LABELS, type Scores } from "../engine/scoring";
import type { Level } from "../levels/schema";
import type { LevelProgress, ProgressMap } from "../levels/progress";
import type { TestResult, VerifyReport } from "../verify/verify";

export interface LevelPanelHooks {
  /** null = the M1 sandbox. */
  onSelect(level: Level | null): void;
  onSubmit(level: Level): void;
  onResetCode(level: Level): void;
  /** Load test case `index` of the active level into the live view (e.g. a failed one from the results). */
  onLoadTest(index: number): void;
}

const STYLE = `
#levelPanel { display: flex; flex-direction: column; gap: 8px; }
#levelPanel .lp-list { display: flex; flex-direction: column; gap: 2px; }
#levelPanel .lp-item { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; text-align: left; padding: 4px 8px; }
#levelPanel .lp-item.active { border-color: #58a6ff; background: #1f2a3a; }
#levelPanel .lp-item small { grid-column: 1 / -1; color: #8b949e; font: 11px monospace; }
#levelPanel .lp-solved { color: #56d364; } #levelPanel .lp-unsolved { color: #8b949e; }
#levelPanel .lp-brief { line-height: 1.4; }
#levelPanel .lp-brief p { margin: 0 0 6px; }
#levelPanel .lp-brief ul { margin: 4px 0; padding-left: 18px; color: #8b949e; }
#levelPanel .lp-draft { color: #f0b72f; font-size: 11px; }
#levelPanel .lp-goal { color: #c9d1d9; font-weight: 600; }
#levelPanel table { border-collapse: collapse; font: 12px monospace; width: 100%; }
#levelPanel td, #levelPanel th { padding: 1px 6px 1px 0; text-align: left; vertical-align: top; }
#levelPanel .lp-pass { color: #56d364; } #levelPanel .lp-fail { color: #ff6b6b; }
#levelPanel .lp-hist { color: #8b949e; font-style: italic; }
#levelPanel .lp-actions { display: flex; gap: 6px; flex-wrap: wrap; }
#levelPanel tr.lp-load { cursor: pointer; } #levelPanel tr.lp-load:hover td { background: #161b22; text-decoration: underline; }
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

export class LevelPanel {
  private active: Level | null = null;
  private progress: ProgressMap = {};
  private readonly listEl = el("div", { className: "lp-list" });
  private readonly briefEl = el("div", { className: "lp-brief" });
  private readonly resultsEl = el("div");
  private readonly submitBtn = el("button", { textContent: "Submit (all tests)" });
  private readonly resetBtn = el("button", { textContent: "Reset to starter code" });
  private busy = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly levels: readonly Level[],
    private readonly hooks: LevelPanelHooks,
  ) {
    root.append(el("style", { textContent: STYLE }));
    const levelFs = el("fieldset", {}, el("legend", { textContent: "Levels" }), this.listEl);
    levelFs.style.display = "block";
    this.submitBtn.onclick = () => this.active && !this.busy && this.hooks.onSubmit(this.active);
    this.resetBtn.onclick = () => this.active && this.hooks.onResetCode(this.active);
    const briefFs = el("fieldset", {}, el("legend", { textContent: "Briefing" }), this.briefEl, el("div", { className: "lp-actions" }, this.submitBtn, this.resetBtn), this.resultsEl);
    briefFs.style.display = "block";
    briefFs.dataset.role = "briefing";
    root.append(levelFs, briefFs);
    this.renderList();
    this.renderBriefing();
  }

  setProgress(p: ProgressMap): void {
    this.progress = p;
    this.renderList();
  }

  /** Select a level (or the sandbox) and notify main. */
  select(level: Level | null): void {
    this.active = level;
    this.renderList();
    this.renderBriefing();
    this.resultsEl.replaceChildren();
    this.hooks.onSelect(level);
  }

  get current(): Level | null {
    return this.active;
  }

  private renderList(): void {
    const items: HTMLElement[] = [];
    const sandbox = el("button", { className: "lp-item" + (this.active === null ? " active" : "") }, el("span", { textContent: "Sandbox" }), el("span", { className: "lp-unsolved", textContent: "M1 demos" }));
    sandbox.onclick = () => this.select(null);
    items.push(sandbox);
    for (const l of this.levels) {
      const p: LevelProgress | undefined = this.progress[l.id];
      const b = el(
        "button",
        { className: "lp-item" + (this.active?.id === l.id ? " active" : "") },
        el("span", { textContent: `${l.act}-${l.order}  ${l.title}` }),
        el("span", { className: p?.solved ? "lp-solved" : "lp-unsolved", textContent: p?.solved ? "solved" : "unsolved" }),
        el("small", { textContent: p?.best ? `best: ${scoreLine(p.best)}` : "" }),
      );
      b.onclick = () => this.select(l);
      items.push(b);
    }
    this.listEl.replaceChildren(...items);
  }

  private renderBriefing(): void {
    const l = this.active;
    const fs = this.briefEl.parentElement!;
    fs.style.display = l ? "block" : "none";
    if (!l) return this.briefEl.replaceChildren();
    const parts: Node[] = [el("div", {}, el("strong", { textContent: l.title }), `  for ${l.client}`)];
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
  verifying(total: number): void {
    this.busy = true;
    this.submitBtn.disabled = true;
    this.resultsEl.replaceChildren(el("div", { className: "lp-hist", textContent: `Verifying ${total} test${total === 1 ? "" : "s"}...` }));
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
    const head = el("div", { className: report.passed ? "lp-pass" : "lp-fail", textContent: report.passed ? "SOLVED: every test passes." : `Not solved: ${failed} of ${report.tests.length} test${report.tests.length === 1 ? "" : "s"} failed. Click a failed test to load it.` });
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
