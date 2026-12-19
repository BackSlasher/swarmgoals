// Level select and the Brief. Plain DOM, no framework. (Results, the test
// chips, "Reset to starter code" and the Plan tab live elsewhere: resultsPanel.ts,
// main.ts, planPanel.ts.)
// main.ts owns the worker(s) and the editor; this panel only renders and calls back.
// Styles: src/ui/style/app.css (.lp).

import type { Scores } from "../engine/scoring";
import type { Level } from "../levels/schema";
import type { LevelProgress, ProgressMap } from "../levels/progress";
import { referencePanel } from "./referencePanel";
import { appStore, type JsonStore } from "../storage";
import { droneCountRange } from "../engine/testcase";
import { DEFAULT_MAX_KEYS, DEFAULT_MAX_VALUE_BYTES, DEFAULT_SENSOR_RANGE } from "../engine/level";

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
  /** The Brief's "see the Plan tab" link was clicked. */
  onOpenPlan(): void;
  /** Where revealed nudges are remembered (default: the app store). */
  store?: JsonStore;
  /** Whether a level's story ("The job") starts folded: after its first run. Default: open. */
  storyFolded?(levelId: string): boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

/** The Brief's technical line: swarm size, radio, time, CPU, memory, tests. Broadcast
 *  limits appear only when a level sets its own (smaller radios are a puzzle). */
export function limitsLine(l: Pick<Level, "config" | "tests">): string {
  const c = l.config;
  const { min, max } = droneCountRange(c, l.tests);
  const drones = min === max ? `${min} drones` : `${min} to ${max} drones (it varies by test)`;
  // the sensor range, in campaign levels whose robots have sense()
  const sensor = c.api?.includes("sense") ? `, sensor range ${c.sensorRange ?? DEFAULT_SENSOR_RANGE}` : "";
  const keys = c.comm.maxKeys ?? DEFAULT_MAX_KEYS;
  const bytes = c.comm.maxValueBytes ?? DEFAULT_MAX_VALUE_BYTES;
  const radio = keys !== DEFAULT_MAX_KEYS || bytes !== DEFAULT_MAX_VALUE_BYTES ? `, radios carry ${keys} broadcast key${keys === 1 ? "" : "s"} per tick of at most ${bytes} byte${bytes === 1 ? "" : "s"} each` : "";
  return `${drones}, comm range ${c.comm.range}${radio}${sensor}, time limit ${c.maxTicks} ticks, ${c.vm.instructionBudget.toLocaleString("en")} instructions per tick, ${Math.round(c.vm.memoryCap / 1024)} KiB memory, ${l.tests.length} test${l.tests.length === 1 ? "" : "s"}.`;
}

/** A best-scores line; the Drones score only where the level shows it (LevelFile.scoreDrones). */
function scoreLine(s: Scores | null, scoreDrones = true): string {
  if (!s) return "no score yet";
  return `${s.codeSize} tok  ${s.ticks} ticks  ${scoreDrones ? `${s.drones} drones  ` : ""}${s.energy} energy`;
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
    return { id: l.id, label: `${l.act}-${l.order}  ${l.title}`, num: `${l.act}-${l.order}`, title: l.title, solved: !!p?.solved, active: l.id === activeId, best: p?.best ? `best: ${scoreLine(p.best, !!l.scoreDrones)}` : "" };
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
  /** The Brief's "Drone reference" is open (kept across levels in this session). */
  private referenceOpen = false;
  private readonly briefEl = el("div", { className: "lp-brief" });
  private readonly nudges: NudgeStore;

  constructor(
    private readonly listRoot: HTMLElement,
    private readonly root: HTMLElement,
    private readonly levels: readonly Level[],
    private readonly hooks: LevelPanelHooks,
  ) {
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
    // Order: who the job is for, the story (read first; folded after the level's first run, so revisits
    // lead with the goal), the goal, how to proceed, a pointer to the Plan tab, notes and limits.
    // The title is in the top bar.
    const client = el("div", { className: "lp-clientrow" }, el("span", { className: "lp-client" }, "Job for ", el("b", { textContent: l.client })));
    if (l.meta.draft) {
      const note = `Draft content: ${l.meta.note ?? "awaiting review"}`;
      const pill = el("span", { className: "lp-draft", textContent: "DRAFT", title: note });
      pill.setAttribute("aria-label", note);
      client.append(pill);
    }
    const story = el("details", { className: "lp-story", open: !this.hooks.storyFolded?.(l.id) }, el("summary", {}, el("span", { className: "sub-head", textContent: "The job" })));
    story.dataset.role = "story";
    for (const para of l.briefing.split(/\n\s*\n/)) story.append(el("p", { textContent: para }));
    const parts: Node[] = [client, story, el("p", { className: "lp-goal" }, el("b", { textContent: "Goal" }), " ", l.goal)];
    if (l.nudges?.length) parts.push(this.nudgeBox(l));
    if (l.config.plan != null) parts.push(this.planPointer());
    if (l.hints?.length) parts.push(el("div", { className: "sub-head lp-notes-head", textContent: "Notes" }), el("ul", {}, ...l.hints.map((h) => el("li", {}, ...withCode(h)))));
    parts.push(
      el("div", {
        className: "lp-hist",
        textContent: limitsLine(l),
      }),
    );
    parts.push(referencePanel(this.referenceOpen, (open) => (this.referenceOpen = open), l.config.api));
    this.briefEl.replaceChildren(...parts);
  }

  /** One line where the plan used to be, so first-time players find the Plan tab. */
  private planPointer(): HTMLElement {
    const a = el("a", { href: "#", className: "lp-plan-link", textContent: "see the Plan tab" });
    a.onclick = (e) => {
      e.preventDefault();
      this.hooks.onOpenPlan();
    };
    const p = el("p", { className: "lp-plan-pointer" }, "This level has a plan: ", a, ".");
    p.dataset.role = "plan-pointer";
    return p;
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
          // The new hint scrolls into view within its own scroll area only (never the page or the editor).
          const li = box.querySelector<HTMLElement>(".lp-nudge-new");
          if (li) scrollWithin(li, (box.querySelector<HTMLElement>(".lp-nudge-more") ?? li));
        };
        kids.push(more);
      }
      box.replaceChildren(...kids);
    };
    render();
    return box;
  }
}

/** Scroll the nearest scrolling ancestor of `top` just enough to show `top` to `bottom`. */
function scrollWithin(top: HTMLElement, bottom: HTMLElement): void {
  let sc = top.parentElement;
  while (sc && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
  if (!sc) return;
  const box = sc.getBoundingClientRect();
  const t = top.getBoundingClientRect().top;
  const b = bottom.getBoundingClientRect().bottom;
  if (b > box.bottom - 8) sc.scrollTop += Math.min(b - box.bottom + 8, t - box.top - 8);
  else if (t < box.top) sc.scrollTop -= box.top - t + 8;
}

export { scoreLine };
