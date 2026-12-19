// The Results tab of the dock: one place that explains how the last run and the
// last check went. Top to bottom:
//   1. outcome cards: the live run (crash, goal, time limit, or progress while it
//      runs) and the last check of every test (verifying, solved with the score
//      pills, not solved); the newer one first;
//   2. code problems (#problems: errors and warnings grouped by line);
//   3. the tests table (campaign levels): each test's last result; a row loads it.
// main.ts owns the workers and the editor; this panel renders and calls back.
// Pure helpers: resultsModel.ts. Styles: src/ui/style/app.css (.res).

import { SCORE_KEYS, SCORE_LABELS, type Scores } from "../engine/scoring";
import { type TestCase, testTitle } from "../engine/testcase";
import type { CrashReport, WorldSnapshot } from "../engine/types";
import type { RunState } from "../worker/protocol";
import type { TestResult, VerifyReport } from "../verify/verify";
import { crashDoing, crashSentence, isCodeDeath, primaryCrash } from "./crashReport";
import { describeLoadError, type ErrorGroup } from "./diagnostics";
import { h } from "./inspectorView";
import { mascotLabel } from "./animals";
import { type Badge, goalProgress, liveReason, resultsBadge, shortReason, testStatus, type TestStatus } from "./resultsModel";
import { currentTheme } from "./theme/index";

export interface ResultsHooks {
  /** Load test case `index` of the active level into the live view. */
  onLoadTest(index: number): void;
  rewind(tick: number): void;
  selectDrone(id: number): void;
  gotoLine(line: number): void;
  /** Rewind to the start of `tick` and step into drone `id` there. */
  stepIntoAt(tick: number, id: number): void;
  /** The badge on the Results tab changed. */
  onBadge(b: Badge): void;
}

/** The live run, as main.ts sees it. */
export interface LiveRun {
  snap: WorldSnapshot | null;
  runState: RunState;
  /** The level's time limit (campaign), or null. */
  maxTicks: number | null;
  /** "Test 1: gappy" (campaign), or null. */
  testName: string | null;
  /** The code failed to load (a syntax error): the message. */
  loadError: string | null;
}

type Verdict =
  | { kind: "running"; total: number; why: string | null; done: { r: TestResult; index: number }[] }
  | { kind: "done"; report: VerifyReport; best: Scores | null; improved: (keyof Scores)[]; keys: readonly (keyof Scores)[] }
  | { kind: "failed"; message: string };

const UNITS: Record<keyof Scores, string> = { codeSize: "tok", ticks: "ticks", drones: "drones", energy: "energy" };

function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function button(label: string, title: string, onClick: () => void, cls = ""): HTMLButtonElement {
  const b = h("button", { title, class: cls || undefined }, label);
  b.onclick = onClick;
  return b;
}

function link(cls: "drone-link" | "line-link", label: string, title: string, onClick: () => void): HTMLAnchorElement {
  const a = h("a", { href: "#", class: cls, title }, label);
  a.onclick = (e) => {
    e.preventDefault();
    onClick();
  };
  return a;
}

/** An outcome card: tone, kicker (with a right-aligned note) and a headline. */
function card(tone: "bad" | "ok" | "warn" | "info" | "plain", kicker: string, note: string, what: string, ...rest: (Node | null)[]): HTMLElement {
  return h(
    "div",
    { class: `outcome ${tone}` },
    h("div", { class: "kicker" }, h("span", null, kicker), note ? h("span", { class: "note" }, note) : null),
    h("div", { class: "what" }, what),
    ...rest,
  );
}

export class ResultsPanel {
  private tests: readonly TestCase[] | null = null;
  private active = 0;
  /** The last check's per-test results (filled in as a check runs). */
  private results: (TestResult | undefined)[] = [];
  private verdict: Verdict | null = null;
  /** The source the verdict is about: a load of other code drops the verdict card. */
  private verdictSource: string | null = null;
  /** Which card is newer: the live crash, or the verdict. */
  private crashNewer = false;
  private live: LiveRun = { snap: null, runState: "idle", maxTicks: null, testName: null, loadError: null };
  private liveKey = "";
  private problems: ErrorGroup[] = [];

  private readonly liveEl = h("div", { class: "res-live" });
  private readonly verdictEl = h("div", { class: "res-verdict" });
  private readonly problemsHead = h("div", { class: "sub-head" });
  readonly problemsEl = h("div", { id: "problems" });
  private readonly problemsSec = h("section", { class: "res-sec res-problems" }, this.problemsHead, this.problemsEl);
  private readonly testsEl = h("section", { class: "res-sec res-tests" });

  constructor(
    private readonly root: HTMLElement,
    private readonly hooks: ResultsHooks,
  ) {
    root.classList.add("res");
    root.dataset.role = "results";
    root.append(this.verdictEl, this.liveEl, this.problemsSec, this.testsEl);
    this.render();
  }

  /** A new level (its tests), a sandbox (null), or another test of the same level. */
  setTests(tests: readonly TestCase[] | null, active: number): void {
    if (tests !== this.tests) {
      this.results = [];
      this.verdict = null;
      this.verdictSource = null;
    }
    this.tests = tests;
    this.active = active;
    this.render();
  }

  /** A (re)load of `source` into the live view. */
  loaded(source: string): void {
    if (this.verdict && this.verdict.kind !== "running" && source !== this.verdictSource) {
      this.verdict = null;
      this.render();
    }
  }

  setLive(live: LiveRun): void {
    const s = live.snap;
    const o = s?.outcome;
    const g = s?.goal;
    const key = [live.runState, live.loadError, live.testName, s?.tick, o?.kind, o?.tick, g?.filled, g?.heldFor, g?.checkpoint, g?.wrongDrone?.length, s?.stats.errors].join("|");
    const crashedBefore = this.live.snap?.outcome?.kind === "crash";
    this.live = live;
    if (o?.kind === "crash" && !crashedBefore) this.crashNewer = true;
    if (key === this.liveKey) return;
    this.liveKey = key;
    this.render();
  }

  setProblems(groups: ErrorGroup[], onProblem: (g: ErrorGroup) => void): void {
    this.problems = groups;
    this.problemsEl.replaceChildren(
      ...groups.map((g) => {
        const row = h(
          "div",
          { class: `problem ${g.kind === "budget" || g.kind === "override" ? "warning" : "error"}`, title: `Drones: ${g.droneIds.join(", ")}` },
          h("span", { class: "where" }, g.line !== null ? `line ${g.line}${g.column !== undefined ? `:${g.column}` : ""}` : "—"),
          h("span", { class: "what" }, `${plural(g.droneIds.length, "drone")}: ${g.message}`),
          h("span", { class: "muted" }, `${g.kind}, last tick ${g.lastTick}`),
        );
        row.onclick = () => onProblem(g);
        return row;
      }),
    );
    this.render();
  }

  // ---- the check of every test (main.ts submit)

  verifying(total: number, why: string | null, source: string): void {
    this.verdict = { kind: "running", total, why, done: [] };
    this.verdictSource = source;
    this.crashNewer = false;
    this.results = [];
    this.render();
  }

  progressTest(r: TestResult, index: number): void {
    if (this.verdict?.kind !== "running") return;
    this.verdict.done.push({ r, index });
    this.results[index] = r;
    this.render();
  }

  verifyFailed(message: string): void {
    this.verdict = { kind: "failed", message };
    this.render();
  }

  /** `keys`: the scores the level shows (shownScoreKeys); default all. */
  showReport(report: VerifyReport, best: Scores | null, improved: (keyof Scores)[], keys: readonly (keyof Scores)[] = SCORE_KEYS): void {
    this.verdict = { kind: "done", report, best, improved, keys };
    this.results = [...report.tests];
    this.crashNewer = false;
    this.render();
  }

  /** Test `i`'s ✓/✕ for the chips: the last check, else the live run on the active test. */
  status(i: number): TestStatus {
    return testStatus(i, this.active, this.results, this.live.snap?.outcome);
  }

  /** Short result of test `i` for its chip's tooltip, or null. */
  reason(i: number): string | null {
    return this.results[i]?.reason ?? (i === this.active ? (liveReason(this.live.snap?.outcome)?.text ?? null) : null);
  }

  get badge(): Badge {
    const v = this.verdict;
    return resultsBadge({
      crashed: this.live.snap?.outcome?.kind === "crash",
      loadError: !!this.live.loadError,
      verdict: !v ? null : v.kind === "done" ? { kind: "done", passed: v.report.tests.filter((t) => t.passed).length, total: v.report.tests.length } : { kind: v.kind },
      problems: this.problems.length,
    });
  }

  // ---- rendering

  private render(): void {
    this.liveEl.replaceChildren(...this.liveCard());
    this.verdictEl.replaceChildren(...this.verdictCard());
    // The newer card goes first.
    if (this.crashNewer || !this.verdict) this.root.insertBefore(this.liveEl, this.verdictEl);
    else this.root.insertBefore(this.verdictEl, this.liveEl);
    this.problemsSec.hidden = this.problems.length === 0;
    this.problemsHead.textContent = `Code problems (${this.problems.length})`;
    this.renderTests();
    this.hooks.onBadge(this.badge);
  }

  private liveCard(): Node[] {
    const { snap: s, runState, maxTicks, testName, loadError } = this.live;
    const test = testName ? `${testName} · ` : "";
    if (loadError) return [card("bad", "✕ Code error", testName ?? "", `The code failed to load: ${describeLoadError(loadError)}`)];
    if (!s) return [];
    const o = s.outcome;
    const of = maxTicks ? ` of ${maxTicks}` : "";
    const progress = goalProgress(s.goal);
    if (o?.kind === "crash") return [this.crashCard(s, `${test}tick ${o.tick}${of}`, progress)];
    if (o?.kind === "goal") {
      if (this.verdict) return []; // the check of every test says more
      return [card("ok", "✓ Goal reached", `${test}tick ${o.tick}${of}`, `Goal reached at tick ${o.tick}.`)];
    }
    if (o?.kind === "timeout") {
      return [card("warn", "Time limit", `${test}tick ${o.tick}${of}`, `Time's up at tick ${o.tick}: the goal wasn't reached.`, progress ? h("div", { class: "progress" }, progress) : null)];
    }
    if (s.tick === 0 && runState === "idle") {
      if (this.verdict) return [];
      return [h("p", { class: "res-empty muted" }, "Run the code (F5) and what happens shows up here: crashes, the goal, and every test's result.")];
    }
    const label = runState === "running" ? "Running" : runState === "break" || runState === "paused" ? "Paused" : runState === "ended" ? "Ended" : "Ready";
    return [card("plain", label, testName ?? "", `Tick ${s.tick}${of}`, progress ? h("div", { class: "progress" }, progress) : null, ...this.liveDetails(s))];
  }

  /** Lines under the live card: drones on someone else's pixel, error counts. */
  private liveDetails(s: WorldSnapshot): Node[] {
    const out: Node[] = [];
    const wrong = s.goal.wrongDrone ?? [];
    if (wrong.length && s.goal.checkpoint < s.goal.checkpoints) {
      const w = wrong[0]!;
      const more = wrong.length > 1 ? ` (+${wrong.length - 1} more)` : "";
      out.push(h("div", { class: "res-line warn wrong-drone", title: "This pixel is assigned to one drone; another drone there doesn't count." }, `(${w.x}, ${w.y}) wants ${mascotLabel(w.want)}, not ${mascotLabel(w.have)}${more}`));
    }
    const lost = s.failures ?? [];
    if (lost.length) {
      const n = lost.reduce((k, f) => k + f.drones.length, 0);
      const list = lost.map((f) => `${f.drones.map((d) => `#${d}`).join(", ")} at tick ${f.tick} (${f.cause})`).join("; ");
      out.push(h("div", { class: "res-line warn lost-drones", title: "Level-caused failures are part of the level, not crashes: the run goes on without these drones." }, `lost to the level: ${plural(n, "drone", "drones")}: ${list}`));
    }
    const st = s.stats;
    if (st.errors || st.budgetEvents || st.memoryDeaths || st.fried) {
      out.push(h("div", { class: "res-line warn" }, `errors ${st.errors} · budget ${st.budgetEvents} · out of memory ${st.memoryDeaths} · fried ${st.fried}`));
    }
    return out;
  }

  private crashCard(s: WorldSnapshot, note: string, progress: string): HTMLElement {
    const o = s.outcome as Extract<WorldSnapshot["outcome"], { kind: "crash" }>;
    const root = primaryCrash(o)!;
    const tick = o.tick;
    const rows: Node[] = root.drones.map((id) => this.crashRow(s, root, id, tick));
    const others = o.crashes.filter((c) => c !== root);
    if (others.length) {
      const more = h("div", { class: "crash-more" }, `+${plural(others.length, "more crash", "more crashes")}: `);
      others.forEach((c, i) => {
        if (i) more.append("; ");
        more.append(capital(crashSentence(c)), " ", ...c.drones.flatMap((id) => [link("drone-link", `#${id}`, `Select drone #${id}`, () => this.hooks.selectDrone(id)), " "]));
      });
      rows.push(more);
    }
    const first = root.drones[0];
    const line = isCodeDeath(root) && root.line ? root.line : null;
    const acts = h(
      "div",
      { class: "acts" },
      button("⏮ Rewind 5 ticks", `Go back to the start of tick ${Math.max(0, tick - 5)}`, () => this.hooks.rewind(Math.max(0, tick - 5)), "primary"),
      first !== undefined
        ? button("Inspect", line !== null ? `Select drone #${first} and show line ${line}` : `Select drone #${first}`, () => {
            this.hooks.selectDrone(first);
            if (line !== null) this.hooks.gotoLine(line);
          })
        : null,
      progress ? h("span", { class: "progress" }, progress) : null,
    );
    return card("bad", `✕ ${currentTheme().words.crashKicker}`, note, `${capital(crashSentence(root))}.`, ...rows, acts);
  }

  private crashRow(s: WorldSnapshot, c: CrashReport, id: number, tick: number): Node {
    const d = s.drones.find((x) => x.id === id);
    const text = h("span", { class: "crash-doing" });
    if (d) text.append(h("span", { class: "muted" }, `at (${d.x}, ${d.y}) `), crashDoing(d, c), d.status ? h("span", { class: "muted" }, ` · status "${d.status}"`) : "");
    if (isCodeDeath(c) && c.line) {
      const line = c.line;
      text.append(" ", link("line-link", `line ${line}`, `Show line ${line} in the editor`, () => this.hooks.gotoLine(line)));
    }
    const into = button("step into", `Replay tick ${tick} and pause at the first line of drone #${id}`, () => this.hooks.stepIntoAt(tick - 1, id), "small");
    return h("div", { class: "crash-row" }, link("drone-link", `#${id}`, `Select drone #${id}`, () => this.hooks.selectDrone(id)), text, into);
  }

  private verdictCard(): Node[] {
    const v = this.verdict;
    if (!v) return [];
    if (v.kind === "running") {
      const c = card("info", "Checking", `${v.done.length} of ${plural(v.total, "test")}`, `${v.why ? `${v.why} ` : ""}Checking ${v.total === 1 ? "the test" : `all ${v.total} tests`}…`);
      for (const { r, index } of v.done) c.append(h("div", { class: `res-line ${r.passed ? "pass" : "fail"}` }, h("span", { class: "mark" }, r.passed ? "✓" : "✕"), ` ${r.name} (${index + 1}/${v.total}): ${r.passed ? "pass" : "fail"}`));
      return [c];
    }
    if (v.kind === "failed") return [card("bad", "✕ Check failed", "", `Verification failed to run: ${v.message}`)];
    const r = v.report;
    const total = r.tests.length;
    const failed = r.tests.map((t, i) => ({ t, i })).filter((x) => !x.t.passed);
    if (r.passed) {
      const c = card("ok", `★ ${currentTheme().words.solvedKicker.split("·")[0]!.trim()}`, `${total} of ${plural(total, "test")}`, "Solved! Every test passes.");
      c.dataset.role = "verdict";
      if (r.scores) c.append(scorePills(r.scores, v.best, v.improved, v.keys));
      return [c];
    }
    const first = failed[0]!;
    const c = card(
      "bad",
      "✕ Not solved",
      `${failed.length} of ${plural(total, "test")} failed`,
      `Not solved: ${failed.map((f) => f.t.name).join(", ")} failed.`,
      h("div", { class: "res-line" }, `${first.t.name}: ${first.t.reason}`),
      h("div", { class: "acts" }, button(`Load ${first.t.name}`, `Load ${first.t.name} into the live view`, () => this.hooks.onLoadTest(first.i), "primary")),
    );
    c.dataset.role = "verdict";
    return [c];
  }

  private renderTests(): void {
    const tests = this.tests;
    if (!tests) {
      this.testsEl.hidden = true;
      return this.testsEl.replaceChildren();
    }
    this.testsEl.hidden = false;
    const checked = this.results.some(Boolean);
    const head = h("div", { class: "sub-head" }, "Tests", h("span", { class: "sub-note" }, tests.length > 1 ? " · click a row to load it" : ""));
    const live = this.live.snap?.outcome;
    const table = h("table", { class: "tests-table" });
    tests.forEach((t, i) => {
      const r = this.results[i];
      const lr = i === this.active && !r ? liveReason(live) : null;
      const st = this.status(i);
      const cls = st === "passed" ? "pass" : st === "failed" ? "fail" : "none";
      const text = r ? shortReason(r.reason) : lr ? lr.text : "not run";
      const row = h(
        "tr",
        { class: i === this.active ? "cur" : undefined, title: r ? `${testTitle(t)}: ${r.reason}` : lr ? `${testTitle(t)}: this run, ${lr.text}` : testTitle(t) },
        h("td", { class: cls }, `${st === "passed" ? "✓ " : st === "failed" ? "✕ " : ""}${t.name}`),
        h("td", null, t.label ?? ""),
        h("td", { class: cls }, text),
      );
      row.dataset.role = "test-result";
      if (i !== this.active) {
        row.classList.add("load");
        row.onclick = () => this.hooks.onLoadTest(i);
      }
      table.append(row);
    });
    const kids: Node[] = [head, table];
    if (!checked) kids.push(h("p", { class: "res-note muted" }, "Reach the goal in a run and every test is checked."));
    this.testsEl.replaceChildren(...kids);
  }
}

/** The score pills: code size, ticks, drones and energy (or the level's `keys`); new bests marked in colour and in words. */
export function scorePills(s: Scores, best: Scores | null, improved: readonly (keyof Scores)[], keys: readonly (keyof Scores)[] = SCORE_KEYS): HTMLElement {
  const pills: Node[] = keys.map((k) => {
    const isBest = improved.includes(k);
    const tip = `${SCORE_LABELS[k]}: ${s[k]}${isBest ? " (new best)" : best ? ` (best ${best[k]})` : ""}`;
    return h("span", { class: `score-pill${isBest ? " best" : ""}`, title: tip }, h("b", null, String(s[k])), UNITS[k]);
  });
  if (improved.length) pills.push(h("span", { class: "best-badge", title: `New best: ${improved.map((k) => SCORE_LABELS[k]).join(", ")}` }, `new best ×${improved.length}`));
  return h("div", { class: "score-pills" }, ...pills);
}
