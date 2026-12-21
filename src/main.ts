// UI entry: wires the simulation worker to the canvas, the code editor, the
// debugger controls, the timeline, the panels and the hash routes.
//
// Layout (index.html): a slim top bar (where, status), the viewport (canvas,
// toasts, the control bar overlaid along its bottom), and a resizable right
// column with the editor on top and the tabbed dock under it (Brief, Plan,
// Drone, Results), which brings the relevant tab forward by itself (showTab;
// never Plan, which only shows when the level has a plan()). The
// level title in the top bar opens the level picker (with the mode switch).
//
// Sections: setup / state / worker / editor / context and routing / Submit /
// crash and goal / actions / rendering / layout / keyboard / start-up.

import { buildBadge } from "./ui/buildInfo";
import { shownScoreKeys } from "./engine/scoring";
import { applyTestCase, DEFAULT_TEST_SEED, implicitTest, type TestCase, testTitle } from "./engine/testcase";
import type { DroneInspect, FailureEvent, LevelConfig, PauseInfo, WorldSnapshot } from "./engine/types";
import { LEVELS as PUZZLES, type Level, levelById } from "./levels/index";
import { migrateSavedLevels, ProgressStore } from "./levels/progress";
import { EXAMPLE_SCRIPTS, MOCK_PROGRAM_NAMES, PREMADES, type Premade, premadeById } from "./sandbox/premades";
import { SandboxStore, type UserSandbox } from "./sandbox/store";
import { CodeStore } from "./ui/codeStore";
import { type Breakpoint, breakpointLine } from "./engine/breakpoints";
import { crashSummary, isCodeDeath, primaryCrash } from "./ui/crashReport";
import { describeLoadError, type ErrorGroup, errorsKey, groupErrors, groupOverrides } from "./ui/diagnostics";
import { CodeEditor } from "./ui/editor";
import { h, type InspectorUi, renderInspector } from "./ui/inspectorView";
import { firstUnsolved, LevelPanel } from "./ui/levelpanel";
import { PlanPanel, planSource } from "./ui/planPanel";
import { ResultsPanel } from "./ui/resultsPanel";
import { chipLabel, goalPill, goalProgress } from "./ui/resultsModel";
import { isTypingTarget, RendererSwitch } from "./ui/rendererSwitch";
import { padFor } from "./ui/scene3d/timeline";
import { findTest, formatRoute, parseHash, type Route, sameRoute, slug } from "./ui/router";
import { SandboxPanel, type SandboxSelection } from "./ui/sandboxPanel";
import { syncRangeFill, trackRangeFill } from "./ui/style/rangeFill";
import { applyTheme, currentTheme, onThemeChange, themeForLevel } from "./ui/theme/index";
import { paletteFromTheme } from "./ui/scene3d/palette";
import { buildDebugReport, downloadText, reportFileName } from "./ui/debugReport";
import { Toasts } from "./ui/toast";
import { UiPrefsStore } from "./ui/uiPrefs";
import type { VerifyReport } from "./verify/verify";
import {
  DEFAULT_RUNTIME,
  type DebugAction,
  type FromWorker,
  PROTOCOL_VERSION,
  type RunState,
  type RuntimeKind,
  type ToWorkerBody,
  toWorker,
} from "./worker/protocol";

// ---------------------------------------------------------------- setup

/** Developer controls (runtime picker, mock programs, examples, state hash) only with ?dev. */
const DEV = new URLSearchParams(location.search).has("dev");
/** Saved level code is JS, under `<level>:js` keys: code saved by older versions stays under the bare level id, unused. */
const codeKey = (id: string): string => `${id}:js`;
document.body.classList.toggle("dev", DEV);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const programSel = $<HTMLSelectElement>("program");
const runtimeSel = $<HTMLSelectElement>("runtime");
const scriptSel = $<HTMLSelectElement>("script");
const speedIn = $<HTMLInputElement>("speed");
const speedLabel = $<HTMLSpanElement>("speedLabel");
const inspectorEl = $<HTMLDivElement>("inspector");
const statusEl = $<HTMLDivElement>("status");
const whereEl = $<HTMLButtonElement>("where");
const scriptNote = $<HTMLSpanElement>("scriptNote");
const debugLocation = $<HTMLSpanElement>("debugLocation");
const scrub = $<HTMLInputElement>("scrub");
const timelineLabel = $<HTMLSpanElement>("timelineLabel");
const modeSwitch = $<HTMLButtonElement>("modeSwitch");

for (const p of MOCK_PROGRAM_NAMES) programSel.add(new Option(p, p));
for (const s of Object.keys(EXAMPLE_SCRIPTS)) scriptSel.add(new Option(`${s}.js`, s));
runtimeSel.value = DEFAULT_RUNTIME;

const toasts = new Toasts($("toasts"));
migrateSavedLevels(); // before anything reads saved code or progress
const codes = new CodeStore();
const progress = new ProgressStore();
const sandboxes = new SandboxStore();
const prefs = new UiPrefsStore();

// ---------------------------------------------------------------- state

const state = {
  snap: null as WorldSnapshot | null,
  runState: "idle" as RunState,
  tps: 10,
  hash: "",
  message: null as { text: string; cls: string } | null,
  selected: null as number | null,
  inspect: null as DroneInspect | null,
  /** Where the debugger is paused mid-tick (state "break"). */
  pause: null as PauseInfo | null,
  /** Furthest tick reached since the last load: the timeline's end. */
  maxTick: 0,
  /** Level-caused failures seen since the last load, by tick: marked on the timeline
   *  (kept after a rewind: the run is deterministic, so they come round again). */
  failureMarks: new Map<number, FailureEvent[]>(),
  lastRewind: null as { ms: number; resimulated: number; checkpointTick: number | null } | null,
  /** Source of the world the worker is running. */
  loaded: { source: "" },
  limits: null as { instructionBudget: number; memoryCap: number } | null,
  errors: [] as ErrorGroup[],
  errorsKey: "",
  crashKey: "",
  scrubbing: false,
  /** A live run of this load reached the goal and Submit was started for it. */
  autoSubmitted: false,
  /** The loaded code failed to compile: the message. */
  loadError: null as string | null,
  /** Outcome of the live run ("crash@8"), to notice changes. */
  outcomeKey: "",
};

/** What the live view shows: a campaign level and test, a premade sandbox world, or a user sandbox. */
type Context =
  | { kind: "level"; level: Level }
  | { kind: "premade"; premade: Premade }
  | { kind: "mine"; sandbox: UserSandbox; premade: Premade };

let ctx: Context = { kind: "level", level: PUZZLES[0]! };
/** Index of the test case shown in the live view (campaign levels). */
let testIndex = 0;
/** The last Submit's per-test results for the active level. */
let lastResults: VerifyReport["tests"] | null = null;

const puzzle = (): Level | null => (ctx.kind === "level" ? ctx.level : null);
const premade = (): Premade | null => (ctx.kind === "level" ? null : ctx.premade);
const isSandbox = () => ctx.kind !== "level";
/** Puzzle levels always run the JS interpreter; the runtime picker only exists with ?dev. */
const runtimeKind = (): RuntimeKind => (puzzle() || !DEV ? "js" : (runtimeSel.value as RuntimeKind));
/** The real interpreter, not the mock runtime. */
const realRuntime = (): boolean => runtimeKind() !== "mock";
const starterOf = (l: Level): string => l.starterCode;
/** Sandbox demos have one implicit test. Dev only: `?seed=N` overrides its seed. */
const devSeed = (() => {
  const v = new URLSearchParams(location.search).get("seed");
  return v !== null && /^\d+$/.test(v) ? Number(v) >>> 0 : null;
})();
const currentTests = (): TestCase[] => puzzle()?.tests ?? [implicitTest(devSeed ?? DEFAULT_TEST_SEED)];
const currentConfig = (): LevelConfig => puzzle()?.config ?? premade()!.make();
/** The config the shown test runs with: the level's, with the test's overrides (spawn, drone count, goal, plan...). */
const testConfig = (): LevelConfig => applyTestCase(currentConfig(), currentTests()[testIndex] ?? currentTests()[0]!).level;

// ---------------------------------------------------------------- worker

// 3D scene by default, 2D schematic on request (V or the corner button) or without WebGL.
const renderer = new RendererSwitch(canvas, {
  mode: prefs.get().view,
  save: (view) => prefs.update({ view }),
  create3d: async (c) => new (await import("./ui/scene3d/SceneRenderer")).SceneRenderer(c),
  notify: (body) => toasts.show({ id: "view-3d", kind: "info", title: "2D view", body, timeoutMs: 8000 }),
});
renderer.showLinks = DEV;
renderer.insets = { top: 8, bottom: 68 };
renderer.setPalette(paletteFromTheme(currentTheme().scene));
onThemeChange((t) => renderer.setPalette(paletteFromTheme(t.scene)));
const worker = new Worker(new URL("./worker/worker.ts", import.meta.url), { type: "module" });
const send = (body: ToWorkerBody) => worker.postMessage(toWorker(body));

// ---- the Drone tab's folds, value trees, eval box and watches

/** Folded sections ("insp.<key>" in the prefs' collapsed map); unset: Constants folded, the rest open. */
let folds = prefs.get().collapsed;
/** Open value-tree paths: for this session, for every drone. */
const expanded = new Set<string>();
let evalSeq = 0;
/** Whose watches: the level, or the sandbox. */
const watchKey = (): string => (ctx.kind === "level" ? ctx.level.id : ctx.kind === "mine" ? `sandbox:${ctx.sandbox.id}` : `sandbox:${ctx.premade.id}`);
const sendWatches = () => send({ type: "setWatches", exprs: [...inspUi.watches] });
function setWatches(list: string[]): void {
  prefs.update({ watches: { ...prefs.get().watches, [watchKey()]: list } });
  sendWatches();
  renderInspectorPanel();
}
const evalInput = h("input", { type: "text", class: "eval-input", placeholder: "an expression, e.g. pos() or frames[frame]", spellcheck: "false", autocomplete: "off", "aria-label": "Expression to evaluate as this drone" });
evalInput.onkeydown = (e) => {
  e.stopPropagation(); // the page's shortcuts (F10 etc.) are not for this box
  if (e.key !== "Enter") return;
  const expr = evalInput.value.trim();
  if (!expr || !state.pause || state.selected !== state.pause.droneId) return;
  send({ type: "eval", requestId: ++evalSeq, droneId: state.selected, expr });
};
const inspUi: InspectorUi = {
  folded: (key) => folds[`insp.${key}`] ?? key === "constants",
  toggleFold(key) {
    folds = { ...prefs.get().collapsed, [`insp.${key}`]: !inspUi.folded(key) };
    prefs.update({ collapsed: folds });
    renderInspectorPanel();
  },
  expanded,
  toggleExpand(path) {
    if (!expanded.delete(path)) expanded.add(path);
    renderInspectorPanel();
  },
  evalInput,
  evalResult: null,
  get watches() {
    return prefs.get().watches[watchKey()] ?? [];
  },
  pin(expr) {
    if (!inspUi.watches.includes(expr)) setWatches([...inspUi.watches, expr]);
  },
  unpin(expr) {
    setWatches(inspUi.watches.filter((w) => w !== expr));
  },
};


worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.v !== PROTOCOL_VERSION) {
    state.message = { text: `worker protocol v${m.v}, UI expects v${PROTOCOL_VERSION}`, cls: "crash" };
    return renderStatus();
  }
  switch (m.type) {
    case "ready":
      state.message = m.loadErrors.length ? { text: `Script failed to load: ${describeLoadError(m.loadErrors[0]!.message)}`, cls: "crash" } : null;
      state.loadError = m.loadErrors[0]?.message ?? null;
      state.maxTick = 0;
      state.failureMarks.clear();
      state.lastRewind = null;
      renderResultsLive();
      // A code error that stops the run brings Results forward (not when a level is just being opened).
      if (state.loadError && !openingContext) showTab("results");
      openingContext = false;
      break;
    case "setupErrors":
      // The top-level code failed when the setup phase ran it (first step or run).
      state.message = { text: `Script failed to load: ${describeLoadError(m.loadErrors[0]!.message)}`, cls: "crash" };
      state.loadError = m.loadErrors[0]!.message;
      renderResultsLive();
      showTab("results");
      break;
    case "snapshot":
      onSnapshot(m);
      break;
    case "debugPaused":
      onDebugPaused(m.pause);
      break;
    case "inspectResult":
      state.inspect = m.drone;
      renderInspectorPanel();
      updateLastLine();
      break;
    case "evalResult":
      if (m.requestId !== evalSeq) break; // an older eval
      inspUi.evalResult = { expr: m.expr, result: m.result };
      renderInspectorPanel();
      break;
    case "rewound":
      state.lastRewind = { ms: m.ms, resimulated: m.resimulated, checkpointTick: m.checkpointTick };
      state.message = null;
      renderTimeline();
      break;
    case "runEnded":
      break; // the snapshot that precedes it carries the outcome
    case "error":
      state.message = { text: `Error: ${m.message}`, cls: "crash" };
      break;
  }
  renderStatus();
};
worker.onerror = (e) => {
  state.message = { text: `Worker failed: ${e.message}`, cls: "crash" };
  renderStatus();
};

function onSnapshot(m: Extract<FromWorker, { type: "snapshot" }>): void {
  const glide = m.state === "running" ? Math.max(16, 1000 / m.ticksPerSecond) : 120;
  renderer.push(m.snapshot, performance.now(), glide);
  state.snap = m.snapshot;
  // Pausing (or stepping a tick) with a drone selected brings its tab forward.
  if (m.state === "paused" && state.runState !== "paused" && state.selected !== null) showTab("inspector");
  state.runState = m.state;
  state.tps = m.ticksPerSecond;
  state.hash = m.hash;
  state.maxTick = Math.max(state.maxTick, m.snapshot.tick);
  for (const f of m.snapshot.failures ?? []) if (!state.failureMarks.has(f.tick)) state.failureMarks.set(f.tick, m.snapshot.failures!.filter((g) => g.tick === f.tick));
  // Outcomes show as the state pill and in Results; other notes ("rewinding...") last until the next snapshot.
  if (state.message && state.message.cls !== "crash") state.message = null;
  if (m.state !== "break" && state.pause) {
    state.pause = null;
    editor.setCurrentLine(null);
    renderer.pausedDrone = null;
  }
  updateErrors(m.snapshot);
  const crashKey = m.snapshot.outcome?.kind === "crash" ? `${m.snapshot.outcome.tick}` : "";
  renderResultsLive();
  if (crashKey !== state.crashKey) {
    state.crashKey = crashKey;
    renderCrash(m.snapshot);
    if (crashKey) showTab("results"); // the outcome card explains the crash
  }
  const out = m.snapshot.outcome;
  const outcomeKey = out ? `${out.kind}@${out.tick}` : "";
  if (outcomeKey !== state.outcomeKey) {
    state.outcomeKey = outcomeKey;
    renderTests(); // the active chip shows the live run's ✓/✕
  }
  if (m.snapshot.outcome?.kind === "goal") onLiveGoal(m.snapshot);
  renderTimeline();
  renderDebugUi();
  updateLastLine();
}

function onDebugPaused(p: PauseInfo): void {
  showTab("inspector");
  inspUi.evalResult = null; // it was this drone's state at the last pause
  if (state.selected !== p.droneId) send({ type: "inspect", droneId: p.droneId }); // e.g. a Reset's inspect request is still on its way
  state.pause = p;
  renderer.pausedDrone = p.droneId;
  state.selected = p.droneId;
  renderer.selected = p.droneId;
  editor.setCurrentLine(p.line);
  renderDebugUi();
  updateLastLine();
}

// ---------------------------------------------------------------- editor

/** Where the editor's code is saved for the current context. */
function codeTarget(): { save(code: string): void; bpKey: string } {
  const c = ctx;
  if (c.kind === "level") return { save: (code) => codes.saveCode(codeKey(c.level.id), code), bpKey: codeKey(c.level.id) };
  if (c.kind === "premade") return { save: (code) => codes.saveCode(c.premade.codeKey, code), bpKey: c.premade.codeKey };
  return { save: (code) => sandboxes.saveCode(c.sandbox.id, code), bpKey: `my:${c.sandbox.id}` };
}

let pendingSave: { timer: ReturnType<typeof setTimeout>; run: () => void } | null = null;
function flushSave(): void {
  if (!pendingSave) return;
  clearTimeout(pendingSave.timer);
  const p = pendingSave;
  pendingSave = null;
  p.run();
}

let settingCode = false;
let lastBreakpoints: number[] = [];

/** A breakpoint just set on a top-level line can't hit until the next Reset (setup has run): say so. */
async function hintSetupBreakpoint(added: number[]): Promise<void> {
  if (runtimeKind() !== "js" || codeModified() || inSetup()) return;
  const { compileProgram } = await import("./jsvm/compile");
  let top: Set<number>;
  try {
    top = new Set(compileProgram(state.loaded.source, { api: currentConfig().api }).main.lines);
  } catch {
    return; // doesn't compile: nothing ran
  }
  const line = added.find((l) => top.has(l));
  if (line === undefined) return;
  toasts.show({
    id: "setup-breakpoint",
    kind: "info",
    title: "Top-level code already ran",
    body: `Line ${line} runs once per drone, at setup before tick 1. Reset to run it again and pause there.`,
    actions: [{ label: "Reset", title: "Reload the world: setup runs again and pauses at the breakpoint", onClick: () => load() }],
    timeoutMs: 8000,
  });
}
const editor = new CodeEditor({
  parent: $("editor"),
  doc: "",
  onChange: (code) => {
    if (settingCode) return;
    flushSave();
    const target = codeTarget();
    const run = () => target.save(code);
    pendingSave = { timer: setTimeout(() => flushSave(), 300), run };
    renderDebugUi();
    updateLastLine();
  },
  selectedDrone: () => state.selected,
  onBreakpointsChange: (bps) => {
    const lines = bps.map(breakpointLine);
    if (!settingCode) {
      codes.saveBreakpoints(codeTarget().bpKey, bps);
      const added = lines.filter((l) => !lastBreakpoints.includes(l));
      if (added.length) void hintSetupBreakpoint(added);
    }
    lastBreakpoints = lines;
    send({ type: "setBreakpoints", lines: bps });
    queueMicrotask(renderDebugUi); // the debug strip counts them (after `editor` exists)
  },
});

function setEditorCode(code: string, bps: Breakpoint[]): void {
  settingCode = true;
  try {
    editor.setCode(code, bps);
  } finally {
    settingCode = false;
  }
}

/** Put the context's saved code (or its starter / example code) into the editor. */
function showContextCode(): void {
  const c = ctx;
  editor.setApi(currentConfig().api);
  if (c.kind === "level") return setEditorCode(codes.loadCode(codeKey(c.level.id)) ?? starterOf(c.level), codes.loadBreakpoints(codeKey(c.level.id)));
  if (c.kind === "premade") {
    setEditorCode(codes.loadCode(c.premade.codeKey) ?? EXAMPLE_SCRIPTS[c.premade.script]!, codes.loadBreakpoints(c.premade.codeKey));
  } else setEditorCode(c.sandbox.code, codes.loadBreakpoints(`my:${c.sandbox.id}`));
  scriptSel.value = c.premade.script;
  programSel.value = c.premade.program;
}

// ---------------------------------------------------------------- context and routing

const levelPanel = new LevelPanel($("levelList"), $("levelPanel"), PUZZLES, {
  onSelect: (l) => {
    closePicker();
    navigate({ mode: "campaign", levelId: l.id, test: null });
  },
  onOpenPlan: () => showTab("plan"),
  storyFolded: (id) => prefs.get().storyFolded.includes(id),
});
levelPanel.setProgress(progress.all());

/** The Plan tab: plan() as tables, hover linked to the field (hidden when the level has no plan). */
const planPanel = new PlanPanel({
  onHover: (hl) => (renderer.highlight = hl),
  copy: async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  },
});
$("planPanel").append(planPanel.el);

const resultsPanel = new ResultsPanel($("results"), {
  onLoadTest: (i) => selectTest(i),
  rewind: (t) => rewind(t),
  selectDrone: (id) => selectDrone(id),
  gotoLine: (line) => editor.gotoLine(line),
  stepIntoAt: (t, id) => {
    rewind(t);
    selectDrone(id);
    send({ type: "debug", action: "stepInto", droneId: id });
  },
  onBadge: (b) => {
    const el = $("resultsBadge");
    el.textContent = b?.text ?? "";
    el.className = b ? `badge ${b.tone}` : "badge";
    el.title = b?.title ?? "";
  },
});

/** Tell the Results tab about the live run. */
function renderResultsLive(): void {
  const l = puzzle();
  resultsPanel.setLive({
    snap: state.snap,
    runState: state.runState,
    maxTicks: l?.config.maxTicks ?? null,
    testName: l ? testTitle(currentTests()[testIndex]!) : null,
    loadError: state.loadError,
  });
}

/** Format code (the ⋯ menu, Shift+Alt+F). Code that doesn't parse is left alone, with a toast. */
const FORMAT_SHORTCUT = "Shift+Alt+F";
async function formatEditorCode(): Promise<void> {
  const r = await editor.format();
  if (r.ok) toasts.close("format");
  else toasts.show({ id: "format", kind: "failure", title: r.message, timeoutMs: 6000 });
  editor.focus();
}

/** Reset to starter code: in the editor bar's ⋯ menu, with a confirm step. */
function resetToStarter(): void {
  const l = puzzle();
  if (!l) return;
  codes.clearCode(codeKey(l.id));
  setEditorCode(starterOf(l), editor.breakpoints);
  load();
}
{
  const btn = $<HTMLButtonElement>("codeMenu");
  const menu = $("codeMenuList");
  const close = (focus = false) => {
    if (menu.hidden) return;
    menu.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (focus) btn.focus();
  };
  const item = (label: string, onClick: () => void, cls = "") => {
    const b = h("button", { role: "menuitem", class: cls || undefined }, label);
    b.onclick = onClick;
    return b;
  };
  const showItems = () => {
    const format = item("Format code", () => {
      close(true);
      void formatEditorCode();
    }, "menu-format");
    format.append(h("kbd", { "aria-hidden": "true" }, FORMAT_SHORTCUT));
    format.setAttribute("aria-keyshortcuts", FORMAT_SHORTCUT);
    format.title = `Format the code: indentation, spacing, quotes and line breaks (${FORMAT_SHORTCUT})`;
    if (!puzzle()) {
      menu.replaceChildren(format);
      return format;
    }
    const reset = item("Reset to starter code…", () => {
      // confirm in place
      const yes = item("Reset code", () => {
        close(true);
        resetToStarter();
      }, "danger");
      yes.dataset.role = "confirm-reset";
      menu.replaceChildren(h("p", { class: "menu-note" }, "Replace your code with this level's starter code? Your changes are lost."), h("div", { class: "menu-acts" }, yes, item("Cancel", () => close(true))));
      yes.focus();
    }, "lp-reset");
    menu.replaceChildren(format, reset);
    return format;
  };
  btn.onclick = () => {
    if (!menu.hidden) return close();
    const first = showItems();
    menu.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    first.focus();
  };
  menu.onkeydown = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const items = [...menu.querySelectorAll<HTMLElement>("[role=menuitem]")];
      const i = items.indexOf(document.activeElement as HTMLElement);
      items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      e.preventDefault();
    }
  };
  document.addEventListener("pointerdown", (e) => {
    if (!$("codeMenuWrap").contains(e.target as Node)) close();
  });
}

const sandboxPanel = new SandboxPanel($("sandboxList"), PREMADES, sandboxes, {
  onSelect: (sel: SandboxSelection) => {
    closePicker();
    navigate(sel.kind === "premade" ? { mode: "sandbox", premade: sel.id } : { mode: "sandbox-mine", id: sel.id });
  },
  onSaveAs: (name) => {
    const base = premade();
    if (!base) return null;
    flushSave();
    return sandboxes.create(name, base.id, editor.code);
  },
  onDeleted: (id) => {
    if (ctx.kind === "mine" && ctx.sandbox.id === id) navigate({ mode: "sandbox", premade: ctx.premade.id });
    else sandboxPanel.setActive(selection());
  },
});

function selection(): SandboxSelection | null {
  if (ctx.kind === "premade") return { kind: "premade", id: ctx.premade.id };
  if (ctx.kind === "mine") return { kind: "mine", id: ctx.sandbox.id };
  return null;
}

function currentRoute(): Route {
  const c = ctx;
  if (c.kind === "level") return { mode: "campaign", levelId: c.level.id, test: testIndex > 0 ? slug(c.level.tests[testIndex]!.name) : null };
  if (c.kind === "premade") return { mode: "sandbox", premade: c.premade.id };
  return { mode: "sandbox-mine", id: c.sandbox.id };
}

/** Make the URL show the current context; push a history entry or replace the current one. */
function syncHash(push: boolean): void {
  const hash = formatRoute(currentRoute());
  if (hash !== location.hash) {
    if (push) history.pushState(null, "", hash);
    else history.replaceState(null, "", hash);
  }
  prefs.update(isSandbox() ? { lastSandbox: hash } : { lastCampaign: hash });
}

/** Go to a route and add it to the history (Back returns here). */
function navigate(r: Route): void {
  applyRoute(r);
  syncHash(true);
}

/** False until the first context has been shown (ctx starts as a placeholder). */
let contextShown = false;
/** A new level or sandbox is loading: its load errors don't pull the Results tab forward. */
let openingContext = false;

function setContext(next: Context, ti: number): void {
  const same =
    contextShown &&
    ((next.kind === "level" && ctx.kind === "level" && next.level === ctx.level) ||
    (next.kind === "premade" && ctx.kind === "premade" && next.premade === ctx.premade) ||
    (next.kind === "mine" && ctx.kind === "mine" && next.sandbox.id === ctx.sandbox.id));
  if (same && ti === testIndex) return;
  const startUp = !contextShown;
  contextShown = true;
  openingContext = !same;
  flushSave();
  if (!same) {
    toasts.close("verdict"); // a Solved / Not solved verdict belongs to the level it was about
    renderer.resetView(); // a new field starts at the default 3D framing
    ctx = next;
    lastResults = null;
    testIndex = ti;
    showContextCode();
  } else testIndex = ti;
  // The shown test's plan: a test may replace the level's (it's a no-op when the plan is the same).
  planPanel.show(planSource(testConfig(), next.kind === "level" && next.level.planIndex === "id"));
  editor.setPlan(testConfig().plan);
  renderMode();
  // A new level opens on its Brief; at start-up a collapsed dock stays collapsed.
  if (!same) showTab(defaultTab(), { top: true, expand: !startUp });
  renderTests();
  load();
}

function applyRoute(r: Route): void {
  if (r.mode === "none") r = { mode: "campaign", levelId: firstUnsolved(PUZZLES, progress.all())!.id, test: null };
  if (r.mode === "campaign") {
    let level = levelById(r.levelId);
    if (!level) {
      toasts.show({ id: "route", kind: "failure", title: `Unknown level '${r.levelId}'`, body: "Opened the first level instead.", timeoutMs: 6000 });
      level = PUZZLES[0]!;
    }
    const ti = findTest(level.tests, r.test);
    if (r.test !== null && ti < 0) toasts.show({ id: "route", kind: "failure", title: `Unknown test '${r.test}'`, body: `${level.title} has ${level.tests.map((t) => t.name).join(", ")}.`, timeoutMs: 6000 });
    setContext({ kind: "level", level }, Math.max(0, ti));
    return;
  }
  if (r.mode === "sandbox-mine") {
    const s = sandboxes.get(r.id);
    const base = s && premadeById(s.baseWorld);
    if (s && base) return setContext({ kind: "mine", sandbox: s, premade: base }, 0);
    toasts.show({ id: "route", kind: "failure", title: `Unknown sandbox '${r.id}'`, body: "Opened a premade world instead.", timeoutMs: 6000 });
    return setContext({ kind: "premade", premade: PREMADES[0]! }, 0);
  }
  let p = premadeById(r.premade);
  if (!p && r.premade) toasts.show({ id: "route", kind: "failure", title: `Unknown sandbox world '${r.premade}'`, timeoutMs: 6000 });
  if (!p) {
    // plain #/sandbox: the last sandbox place, or the first premade
    const last = parseHash(prefs.get().lastSandbox ?? "");
    if (last.mode === "sandbox-mine" && sandboxes.get(last.id)) return applyRoute(last);
    p = (last.mode === "sandbox" && premadeById(last.premade)) || PREMADES[0]!;
  }
  setContext({ kind: "premade", premade: p }, 0);
}

function onUrlChange(): void {
  const r = parseHash(location.hash);
  if (r.mode !== "none" && sameRoute(r, currentRoute())) return;
  applyRoute(r);
  syncHash(false);
}
window.addEventListener("popstate", onUrlChange);
window.addEventListener("hashchange", onUrlChange);

/** Switch between Campaign and Sandbox, returning to where the player was last in that mode. */
function toggleMode(): void {
  const p = prefs.get();
  if (isSandbox()) navigate(p.lastCampaign ? parseHash(p.lastCampaign) : { mode: "none" });
  else navigate(p.lastSandbox ? parseHash(p.lastSandbox) : { mode: "sandbox", premade: null });
}
modeSwitch.onclick = () => {
  toggleMode(); // the picker stays open on the other mode's list
  focusPickerItem();
};

// ---------------------------------------------------------------- the level picker (top bar)

const picker = $("levelPicker");
function focusPickerItem(): void {
  const list = isSandbox() ? $("sandboxList") : $("levelList");
  (list.querySelector<HTMLElement>(".lp-item.active") ?? list.querySelector<HTMLElement>(".lp-item"))?.focus({ preventScroll: true });
}
function openPicker(): void {
  picker.hidden = false;
  whereEl.setAttribute("aria-expanded", "true");
  const active = picker.querySelector<HTMLElement>(".lp-item.active");
  if (active) active.scrollIntoView({ block: "nearest" });
  focusPickerItem();
}
function closePicker(focusWhere = false): void {
  if (picker.hidden) return;
  picker.hidden = true;
  whereEl.setAttribute("aria-expanded", "false");
  if (focusWhere) whereEl.focus();
}
whereEl.onclick = () => (picker.hidden ? openPicker() : closePicker());
picker.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !(e.target instanceof HTMLInputElement)) {
    e.stopPropagation();
    closePicker(true);
  }
  // Up and Down move between the rows.
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.target instanceof HTMLElement && e.target.classList.contains("lp-item")) {
    const items = [...picker.querySelectorAll<HTMLElement>(".lp-item")].filter((x) => x.offsetParent !== null);
    const next = items[items.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  }
});
document.addEventListener("pointerdown", (e) => {
  if (!picker.hidden && !(e.target as Element).closest?.(".where-wrap")) closePicker();
});

/** The top bar's picker button: "1-2 Crossing paths ✓ solved", or the sandbox's name. */
function renderWhere(): void {
  const c = ctx;
  const chev = h("span", { class: "chev", "aria-hidden": "true" });
  if (c.kind === "level") {
    const solved = progress.get(c.level.id).solved;
    whereEl.replaceChildren(h("span", { class: "where-num" }, `${c.level.act}-${c.level.order}`), h("span", { class: "where-title" }, c.level.title), solved ? h("span", { class: "where-solved" }, "✓ solved") : "", chev);
    whereEl.setAttribute("aria-label", `Level ${c.level.act}-${c.level.order}: ${c.level.title}${solved ? ", solved" : ""}. Choose a level`);
  } else {
    const name = c.kind === "premade" ? c.premade.label : c.sandbox.name;
    whereEl.replaceChildren(h("span", { class: "where-kind" }, c.kind === "premade" ? "Sandbox" : "My sandbox"), h("span", { class: "where-title" }, name), chev);
    whereEl.setAttribute("aria-label", `${c.kind === "premade" ? "Sandbox" : "My sandbox"}: ${name}. Choose a sandbox`);
  }
}

/** Mode-dependent chrome: the switch, the picker's list, the Brief tab, the top bar title. */
function renderMode(): void {
  const sandbox = isSandbox();
  document.body.dataset.mode = sandbox ? "sandbox" : "campaign";
  modeSwitch.setAttribute("aria-checked", String(sandbox));
  modeSwitch.title = sandbox ? "Sandbox mode. Switch to Campaign" : "Campaign mode. Switch to Sandbox";
  picker.setAttribute("aria-label", sandbox ? "Choose a sandbox" : "Choose a level");
  $("levelList").hidden = sandbox;
  $("sandboxList").hidden = !sandbox;
  renderTabs();
  $("exampleRow").style.display = sandbox ? "" : "none";
  $("programRow").style.display = sandbox && runtimeKind() === "mock" ? "" : "none";
  runtimeSel.closest("label")!.style.display = sandbox ? "" : "none";
  const c = ctx;
  applyTheme(themeForLevel(c.kind === "level" ? c.level : null));
  if (c.kind === "level") levelPanel.show(c.level);
  else sandboxPanel.setActive(selection());
  renderWhere();
}

/** The test chips in the editor bar ("1 gappy" 2 3 ...), coloured by the last check or the live run. */
function renderTests(): void {
  const l = puzzle();
  const wrap = $("tests");
  const seg = wrap.querySelector<HTMLElement>(".seg")!;
  resultsPanel.setTests(l?.tests ?? null, testIndex);
  wrap.hidden = !l;
  if (!l) return seg.replaceChildren();
  (wrap.querySelector(".tests-label") as HTMLElement).hidden = l.tests.length < 2;
  seg.replaceChildren(
    ...l.tests.map((t, i) => {
      const st = resultsPanel.status(i);
      const why = resultsPanel.reason(i);
      const active = i === testIndex;
      const b = h("button", { role: "tab", title: why ? `${testTitle(t)}\n${st === "passed" ? "✓" : "✕"} ${why}` : testTitle(t), "aria-label": testTitle(t) }, chipLabel(t, i, active, l.tests.length));
      b.setAttribute("aria-selected", String(active));
      b.tabIndex = active ? 0 : -1;
      b.dataset.test = slug(t.name);
      b.className = [active ? "active" : "", st ?? ""].join(" ").trim();
      b.onclick = () => selectTest(i);
      return b;
    }),
  );
}

/** Load test case `i` of the current level into the live view. */
function selectTest(i: number): void {
  const l = puzzle();
  if (!l) return;
  navigate({ mode: "campaign", levelId: l.id, test: slug(l.tests[Math.max(0, Math.min(i, l.tests.length - 1))]!.name) });
}

// ---------------------------------------------------------------- Submit

let verifyWorker: Worker | null = null;
let verifyRequest = 0;
let verifyJob: { level: Level; auto: string | null } | null = null;

/** Run `source` on every test case of `l` in a second worker. `auto`: the live test whose goal triggered it. */
function submit(l: Level, source: string, auto: string | null): void {
  if (!verifyWorker) {
    // A second worker, so verification never disturbs the live run.
    verifyWorker = new Worker(new URL("./worker/worker.ts", import.meta.url), { type: "module" });
    verifyWorker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.v !== PROTOCOL_VERSION) return verifyFailed(`worker protocol v${m.v}, UI expects v${PROTOCOL_VERSION}`);
      if (m.type === "verifyProgress" && m.requestId === verifyRequest && verifyJob?.level === puzzle()) {
        resultsPanel.progressTest(m.result, m.index);
        renderTests(); // the chips fill in as tests finish
      }
      else if (m.type === "verifyResult" && m.requestId === verifyRequest && verifyJob) onVerifyResult(verifyJob, m.report);
      else if (m.type === "error") verifyFailed(m.message);
    };
    verifyWorker.onerror = (e) => verifyFailed(e.message);
  }
  verifyJob = { level: l, auto };
  if (source === editor.code) codes.saveCode(codeKey(l.id), source);
  showTab("results");
  resultsPanel.verifying(l.tests.length, auto ? `Goal reached on ${auto}.` : null, source);
  renderTests();
  toasts.show({
    id: "verdict",
    kind: "info",
    title: auto ? `Goal reached on ${auto}!` : `Submitting ${l.title}`,
    body: `Checking ${l.tests.length === 1 ? "the test" : `all ${l.tests.length} tests`}…`,
    closable: false,
  });
  verifyWorker.postMessage(toWorker({ type: "verify", requestId: ++verifyRequest, level: l.config, source, tests: l.tests, runtime: "js" }));
}

function verifyFailed(message: string): void {
  resultsPanel.verifyFailed(message);
  toasts.show({ id: "verdict", kind: "failure", title: "Verification failed to run", body: message });
}

/** Record a Submit result: progress (solved, best scores), the level list, the results and the verdict toast. */
function onVerifyResult(job: { level: Level; auto: string | null }, report: VerifyReport): void {
  const keys = shownScoreKeys(job.level.scoreDrones);
  const rec = progress.record(job.level.id, report, keys);
  if (job.level === puzzle()) {
    lastResults = report.tests;
    renderTests();
  }
  levelPanel.setProgress(progress.all());
  renderWhere();
  // Progress is recorded even if the player already moved on; the verdict is only shown on its own level.
  if (job.level !== puzzle()) return;
  resultsPanel.showReport(report, rec.progress.best, rec.improved, keys);
  renderTests();
  showTab("results");
  if (report.passed) {
    // The toast announces; the scores and every test's result are in Results.
    const best = rec.improved.length ? ` New best ×${rec.improved.length}.` : "";
    const body = `${job.level.title}: every test passes.${best} Scores are in Results.`;
    const next = PUZZLES.find((l) => l !== job.level && !progress.get(l.id).solved && PUZZLES.indexOf(l) > PUZZLES.indexOf(job.level));
    toasts.show({
      id: "verdict",
      kind: "success",
      title: "Solved!",
      body,
      actions: next ? [{ label: `Next: ${next.title}`, onClick: () => navigate({ mode: "campaign", levelId: next.id, test: null }) }] : [],
    });
  } else {
    const failed = report.tests.map((t, i) => ({ t, i })).filter((x) => !x.t.passed);
    const first = failed[0]!;
    toasts.show({
      id: "verdict",
      kind: "failure",
      title: job.auto ? `Goal reached on ${job.auto}, but not solved yet` : "Not solved",
      body: `${failed.map((f) => f.t.name).join(", ")} failed. Details are in Results.`,
      actions: job.level === puzzle() ? [{ label: `Load ${first.t.name}`, onClick: () => selectTest(first.i) }] : [],
    });
  }
}

// ---------------------------------------------------------------- crash and goal

/** A live run of a puzzle reached its goal: Submit the code that ran, once per load. */
function onLiveGoal(snap: WorldSnapshot): void {
  const l = puzzle();
  if (!l || state.autoSubmitted || !realRuntime() || snap.outcome?.kind !== "goal") return;
  state.autoSubmitted = true;
  submit(l, state.loaded.source, l.tests[testIndex]?.name ?? "the test");
}

function clearCrash(): void {
  state.crashKey = "";
  toasts.close("crash");
}

/** The crash toast (summary, Rewind 5 ticks, Inspect), or close it. It only announces: the Results tab's card has the details. */
function renderCrash(snap: WorldSnapshot): void {
  const o = snap.outcome;
  const summary = crashSummary(o);
  if (!summary || o?.kind !== "crash") return toasts.close("crash");
  const root = primaryCrash(o);
  const first = root?.drones[0];
  // An error or memory death: Inspect also shows the failing line in the editor.
  const line = root && isCodeDeath(root) && root.line ? root.line : null;
  toasts.show({
    id: "crash",
    kind: "crash",
    title: summary,
    actions: [
      { label: "⏮ Rewind 5 ticks", title: `Go back to the start of tick ${Math.max(0, o.tick - 5)}`, onClick: () => rewind(Math.max(0, o.tick - 5)) },
      ...(first !== undefined
        ? [
            {
              label: "Inspect",
              title: line !== null ? `Select drone #${first} in the inspector and show line ${line}` : `Select drone #${first} in the inspector`,
              onClick: () => {
                selectDrone(first);
                if (line !== null) editor.gotoLine(line);
              },
            },
          ]
        : []),
    ],
  });
}

function updateErrors(snap: WorldSnapshot): void {
  const groups = [...groupErrors(snap.drones), ...groupOverrides(snap.drones)];
  const key = errorsKey(groups);
  if (key === state.errorsKey) return;
  state.errorsKey = key;
  state.errors = groups;
  editor.setErrors(groups, selectDrone);
  resultsPanel.setProblems(groups, (g) => {
    if (g.line !== null) editor.gotoLine(g.line);
    selectDrone(g.droneIds[0]!);
  });
}

// ---------------------------------------------------------------- actions

function speedFromSlider(): number {
  return Math.max(1, Math.round(10 ** ((Number(speedIn.value) / 100) * 3))); // 1 .. 1000 ticks/s, log scale
}

/** (Re)load the world with the editor's current code. Clears the crash toast and the run's UI state. */
function load(): void {
  const cfg = currentConfig();
  const source = runtimeKind() === "mock" ? `mock:${programSel.value}` : editor.code;
  state.loaded = { source };
  state.limits = { instructionBudget: cfg.vm.instructionBudget, memoryCap: cfg.vm.memoryCap };
  state.message = null;
  state.pause = null;
  state.maxTick = 0;
  state.failureMarks.clear();
  state.autoSubmitted = false;
  state.loadError = null;
  resultsPanel.loaded(source);
  clearCrash();
  toasts.close("setup-breakpoint"); // this load runs the top-level code again
  editor.setCurrentLine(null);
  editor.setLastLine(null);
  renderer.pausedDrone = null;
  renderer.highlight = null;
  send({ type: "setBreakpoints", lines: editor.breakpoints });
  sendWatches();
  const test = currentTests()[testIndex] ?? currentTests()[0]!;
  const run = applyTestCase(cfg, test).level;
  renderer.setPad(run.chassis === "ground" ? [] : padFor(run.spawn, run.goal, run.width)); // ground robots start at a dock, not a launch pad
  renderer.setDecals(puzzle()?.decals ?? []);
  send({ type: "load", level: cfg, source, test, runtime: runtimeKind() });
  send({ type: "setSpeed", ticksPerSecond: speedFromSlider() });
  if (state.selected !== null) send({ type: "inspect", droneId: state.selected });
  renderStatus();
}

function codeModified(): boolean {
  return realRuntime() && editor.code !== state.loaded.source;
}

function run(): void {
  // After a level's first run its Brief folds the story (from the next time it is shown).
  const l = puzzle();
  if (l && !prefs.get().storyFolded.includes(l.id)) prefs.update({ storyFolded: [...prefs.get().storyFolded, l.id] });
  // Fresh code on a fresh or finished run: load it first (the worker handles messages in order).
  if (codeModified() && (state.runState === "idle" || state.runState === "ended" || state.snap?.tick === 0)) load();
  send({ type: "run" });
}

function debug(action: DebugAction): void {
  if (action === "continue" && state.runState !== "break") return run();
  send({ type: "debug", action, droneId: state.selected });
}

function rewind(tick: number): void {
  state.message = { text: `rewinding to tick ${tick}…`, cls: "warn" };
  renderStatus();
  send({ type: "rewind", tick: Math.max(0, tick) });
}

function stepBack(): void {
  const tick = state.snap?.tick ?? 0;
  rewind(state.runState === "break" ? tick : tick - 1); // mid-tick: back to the start of this tick
}

function selectDrone(id: number | null): void {
  if (id !== null) showTab("inspector");
  state.selected = id;
  renderer.selected = id;
  state.inspect = null; // never show another drone's data (or its last line) meanwhile
  send({ type: "inspect", droneId: id });
  renderInspectorPanel();
  updateLastLine();
}

// ---------------------------------------------------------------- rendering

/** Faint highlight of where the selected drone's last step() ended (between ticks only). */
function updateLastLine(): void {
  const d = state.inspect;
  const between = state.runState === "idle" || state.runState === "paused" || state.runState === "ended";
  const ok = between && state.selected !== null && d !== null && d.id === state.selected && !codeModified();
  editor.setLastLine(ok ? (d.lastEnd?.line ?? null) : null);
}

/** The top bar's three pills: tick, run state (or the outcome), goal progress. Details are in the Results tab. */
function renderStatus(): void {
  const parts: HTMLElement[] = [];
  const span = (text: string, cls = "", title = "") =>
    Object.assign(document.createElement("span"), { textContent: text, className: title ? `${cls} has-tip`.trim() : cls, title });
  const s = state.snap;
  if (s) {
    const l = puzzle();
    if (inSetup()) parts.push(span("tick 0 (setup)", "", "Setup, before tick 1: every drone runs the top-level code once, in id order."));
    else parts.push(span(`tick ${s.tick}${l ? `/${l.config.maxTicks}` : ""}`, "", l ? "Simulation ticks so far / the level's time limit. Every drone runs step() once per tick." : "Simulation ticks so far. Every drone runs step() once per tick."));
    const o = s.outcome;
    const goal = goalPill(s.goal);
    if (state.loadError) parts.push(span("code error", "crash", "The code failed to load: see Results"));
    else if (o?.kind === "crash") parts.push(span("crashed", "crash", `Crash at tick ${o.tick}: see Results`));
    else if (o?.kind === "timeout") parts.push(span("time limit", "warn", `Time limit reached at tick ${o.tick}`));
    else if (!(o?.kind === "goal" && goal?.done)) {
      const st = state.runState === "break" ? "paused" : state.runState;
      parts.push(span(st, `state-${state.runState}`, state.runState === "break" && state.pause ? `Paused at line ${state.pause.line}, drone #${state.pause.droneId}${inSetup() ? ", in setup (the top-level code)" : state.pause.booting ? ", booting (its top-level code)" : ""}` : ""));
    }
    if (goal) {
      const assigned = s.goal.targets?.some((c) => c.drone !== undefined);
      // Colourless pictures (every cell without a colour) count the drone, not its LED.
      const colour = s.goal.targets?.some((c) => c.color !== undefined) ? " showing the right colour" : "";
      const tip = goal.done
        ? o?.kind === "goal" ? `Goal reached at tick ${o.tick}` : "Goal reached"
        : goal.text.startsWith("pixels")
          ? assigned
            ? `Pixels of the picture filled by their own drone (its mascot is on the tile)${colour}. A drone on someone else's pixel doesn't count.`
            : `Pixels of the picture filled by a drone${colour}.`
          : s.goal.checkpoints > 1
            ? `Checkpoints: this goal is a sequence of ${s.goal.checkpoints} pictures (keyframes). Each must be formed and held, in order; this shows how many are done.`
            : "Checkpoint: the goal picture. It counts as done once it has been formed and held long enough.";
      parts.push(span(goal.text, goal.done ? "good" : "", `${tip}${goal.done ? "" : `\n${goalProgress(s.goal)}`}`));
    }
    const lost = s.failures?.flatMap((f) => f.drones) ?? [];
    if (lost.length) parts.push(span(`${lost.length} lost`, "warn", `The level took ${lost.length === 1 ? "a drone" : `${lost.length} drones`} out of the show (not your code; the run goes on):\n${s.failures!.map(failureText).join("\n")}`));
    if (DEV) parts.push(span(`${state.tps} t/s`), span(`${s.drones.length} drones`), span(`hash ${state.hash}`, "dev-hash"));
  }
  // Transient messages (rewinding..., worker errors); outcomes and load errors are in the pills above.
  if (state.message && !state.loadError) parts.push(span(state.message.text, state.message.cls));
  statusEl.replaceChildren(...parts);
}

/** "drone #4: battery failure at tick 21" (several drones: "drones #2, #5: ..."). */
function failureText(f: FailureEvent): string {
  return `${f.drones.length === 1 ? "drone" : "drones"} ${f.drones.map((d) => `#${d}`).join(", ")}: ${f.cause} at tick ${f.tick}`;
}

/** Paused in the setup phase (the top-level code, before tick 1). */
function inSetup(): boolean {
  return state.runState === "break" && state.pause?.tick === 0;
}

const PAUSE_ICON = '<svg class="pz" viewBox="0 0 10 10" aria-hidden="true"><rect x="1.5" y="1" width="2.6" height="8" rx=".8" fill="currentColor"/><rect x="5.9" y="1" width="2.6" height="8" rx=".8" fill="currentColor"/></svg>';

/** The debug strip under the editor (the one "where am I paused" readout) and the run buttons' enabled state. */
function renderDebugUi(): void {
  const p = state.pause;
  const bar = $("debugBar");
  bar.classList.toggle("debugging", !!p);
  if (p) {
    const setup = p.tick === 0;
    debugLocation.innerHTML = `${PAUSE_ICON}${setup ? "setup · " : p.booting ? "boot · " : ""}<b>line ${p.line}</b> · drone #${p.droneId}`;
    debugLocation.title = setup
      ? `Paused in setup (the top-level code, before tick 1), drone #${p.droneId}, at line ${p.line} (${p.reason})`
      : p.booting
        ? `Paused in tick ${p.tick}, drone #${p.droneId} booting: its top-level code runs now, just before its first step(); at line ${p.line} (${p.reason})`
        : `Paused in tick ${p.tick}, drone #${p.droneId}, at line ${p.line} (${p.reason})`;
  } else {
    const n = editor.breakpoints.length;
    debugLocation.textContent = n ? `${n} breakpoint${n === 1 ? "" : "s"} · F9 or gutter click toggles` : "F9 or gutter click: breakpoint";
    debugLocation.title =
      "Set a breakpoint: click the gutter left of a line number, or press F9 on the line. A run pauses there. Right-click the gutter (or Shift+click, long-press, Shift+F9) to break only for one drone.";
  }
  const ended = state.runState === "ended";
  const mock = runtimeKind() === "mock";
  for (const id of ["dbgInto", "dbgOver", "dbgOut"]) $<HTMLButtonElement>(id).disabled = ended || mock;
  $<HTMLButtonElement>("dbgContinue").disabled = ended;
  $<HTMLButtonElement>("clearBps").disabled = editor.breakpoints.length === 0;
  $<HTMLButtonElement>("run").disabled = state.runState === "running" || ended;
  $<HTMLButtonElement>("pause").disabled = state.runState !== "running";
  $<HTMLButtonElement>("step").disabled = ended;
  scriptNote.textContent = mock ? "(the mock runtime ignores this code)" : codeModified() ? "modified: Reset to apply" : "";
}

function renderTimeline(): void {
  const tick = state.snap?.tick ?? 0;
  const end = Math.max(state.maxTick, tick);
  scrub.max = String(end);
  if (!state.scrubbing) scrub.value = String(tick);
  syncRangeFill(scrub);
  // Level-caused failures: a warning-coloured notch with dark edges on the track at each
  // (the edges keep it visible over the filled part too).
  const marks = [...state.failureMarks.keys()].filter((t) => t <= end);
  const notch = "linear-gradient(90deg, var(--surface) 0 1px, var(--warning) 1px 4px, var(--surface) 4px)";
  scrub.style.setProperty("--marks", marks.map((t) => `${notch} ${end > 0 ? ((t / end) * 100).toFixed(2) : 0}% 50% / 5px 100% no-repeat, `).join(""));
  scrub.dataset.failures = marks.join(" ");
  scrub.title = marks.length
    ? `Timeline: drag to rewind or replay up to the furthest tick reached. Marks: ${[...state.failureMarks.values()].flat().map(failureText).join("; ")}`
    : "Timeline: drag to rewind or replay up to the furthest tick reached";
  const lr = state.lastRewind;
  const from = lr?.checkpointTick === null ? "" : ` from tick ${lr?.checkpointTick}`;
  timelineLabel.textContent = `${tick} / ${state.maxTick}`;
  timelineLabel.title = lr ? `last rewind: ${lr.resimulated} ticks re-simulated${from} in ${lr.ms.toFixed(0)} ms` : "";
  $<HTMLButtonElement>("stepBack").disabled = tick === 0 && state.runState !== "break";
}

function sourceLine(line: number): string | null {
  const lines = state.loaded.source.split("\n");
  return line >= 1 && line <= lines.length ? lines[line - 1]! : null;
}

function renderInspectorPanel(): void {
  renderInspector(inspectorEl, state.selected === null ? null : state.inspect, {
    snapshot: state.snap,
    limits: state.limits,
    onGotoLine: (line) => editor.gotoLine(line),
    onSelectDrone: selectDrone,
    sourceLine: realRuntime() ? sourceLine : undefined,
    ui: inspUi,
  });
  $("inspectorHint").textContent = state.selected !== null ? `#${state.selected}` : "";
}

// ---------------------------------------------------------------- layout: the dock, the row splitter and the column splitter

// The dock under the editor shows one tab at a time. It switches itself only in
// response to something the player did or a run ending (showTab's callers),
// never takes keyboard focus and never scrolls the editor. Each tab keeps its
// own scroll position.

type Tab = "level" | "plan" | "inspector" | "results";
const dockEl = $("dock");
const dockCollapse = $<HTMLButtonElement>("dockCollapse");
const tabButtons = [...dockEl.querySelectorAll<HTMLButtonElement>(".dock-tab")];
const tabPanel = (t: Tab) => $(`panel-${t}`);
const tabScroll: Partial<Record<Tab, number>> = {};
let dockTab: Tab = "level";

const tabAvailable = (t: Tab) => (t === "level" ? !isSandbox() : t === "plan" ? planPanel.hasPlan : true);
/** The tab a fresh level (or sandbox) opens on. */
const defaultTab = (): Tab => (isSandbox() ? "inspector" : "level");

function setDockCollapsed(collapsed: boolean, save = true): void {
  dockEl.classList.toggle("collapsed", collapsed);
  dockCollapse.setAttribute("aria-expanded", String(!collapsed));
  const what = collapsed ? "Expand the panel" : "Collapse the panel (more room for the code)";
  dockCollapse.title = what;
  dockCollapse.setAttribute("aria-label", collapsed ? "Expand the panel" : "Collapse the panel");
  if (save) prefs.update({ collapsed: { ...prefs.get().collapsed, dock: collapsed } });
  renderTabs();
}

function renderTabs(): void {
  for (const b of tabButtons) {
    const t = b.dataset.tab as Tab;
    const on = t === dockTab;
    b.hidden = !tabAvailable(t);
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    tabPanel(t).hidden = !on || dockEl.classList.contains("collapsed");
  }
}

/** Bring a tab forward and expand the dock (unless `expand` is false). `top`: start it scrolled to the top. */
function showTab(t: Tab, opts: { top?: boolean; expand?: boolean } = {}): void {
  if (!tabAvailable(t)) t = defaultTab();
  if (t !== dockTab) {
    if (dockTab === "plan") planPanel.leaveRow(); // hidden rows get no mouseleave
    tabScroll[dockTab] = tabPanel(dockTab).scrollTop;
    dockTab = t;
  }
  if (opts.top) tabScroll[t] = 0;
  if (dockEl.classList.contains("collapsed") && opts.expand !== false) setDockCollapsed(false);
  else renderTabs();
  tabPanel(t).scrollTop = tabScroll[t] ?? 0;
}

for (const b of tabButtons) {
  b.onclick = () => showTab(b.dataset.tab as Tab);
  // Arrow keys move between the tabs (one tab stop for the strip).
  b.onkeydown = (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    const shown = tabButtons.filter((x) => !x.hidden);
    const i = shown.indexOf(b);
    const next = e.key === "Home" ? shown[0] : e.key === "End" ? shown[shown.length - 1] : shown[(i + (e.key === "ArrowLeft" ? -1 : 1) + shown.length) % shown.length];
    if (!next) return;
    e.preventDefault();
    showTab(next.dataset.tab as Tab);
    next.focus();
  };
}
dockCollapse.onclick = () => setDockCollapsed(!dockEl.classList.contains("collapsed"));
setDockCollapsed(prefs.get().collapsed.dock ?? false, false);

// The row splitter: drag to share the column's height between the editor and the dock.
const DOCK_MIN = 120;
const EDITOR_MIN = 160;
function setDockHeight(px: number | null): number | null {
  if (px === null) {
    dockEl.style.removeProperty("--dock-h");
    return null;
  }
  const side = $("side").getBoundingClientRect().height;
  const v = Math.round(Math.max(DOCK_MIN, Math.min(side - EDITOR_MIN - 10, px)));
  dockEl.style.setProperty("--dock-h", `${v}px`);
  return v;
}
setDockHeight(prefs.get().dockHeight);
{
  const split = $("rowSplit");
  split.onpointerdown = (e) => {
    split.setPointerCapture(e.pointerId);
    split.classList.add("dragging");
    if (dockEl.classList.contains("collapsed")) setDockCollapsed(false);
    let h: number | null = null;
    split.onpointermove = (ev) => (h = setDockHeight(dockEl.getBoundingClientRect().bottom - ev.clientY - 5));
    split.onpointerup = () => {
      split.onpointermove = null;
      split.onpointerup = null;
      split.classList.remove("dragging");
      if (h !== null) prefs.update({ dockHeight: h });
    };
  };
  split.ondblclick = () => prefs.update({ dockHeight: setDockHeight(null) });
}

const SIDE_MIN = 300;
function setSideWidth(w: number): number {
  const max = Math.max(SIDE_MIN, Math.floor(window.innerWidth * 0.6));
  const v = Math.round(Math.max(SIDE_MIN, Math.min(max, w)));
  document.documentElement.style.setProperty("--side-w", `${v}px`);
  return v;
}
/** Default column width: max(400px, 30% of the window). */
const defaultSideWidth = () => Math.max(400, window.innerWidth * 0.3);
setSideWidth(prefs.get().sideWidth ?? defaultSideWidth());
{
  const split = $("splitter");
  split.onpointerdown = (e) => {
    split.setPointerCapture(e.pointerId);
    split.classList.add("dragging");
    let w = 0;
    split.onpointermove = (ev) => (w = setSideWidth(window.innerWidth - ev.clientX));
    split.onpointerup = () => {
      split.onpointermove = null;
      split.onpointerup = null;
      split.classList.remove("dragging");
      if (w) prefs.update({ sideWidth: w });
    };
  };
  split.ondblclick = () => prefs.update({ sideWidth: setSideWidth(defaultSideWidth()) });
}

// ---------------------------------------------------------------- controls

programSel.onchange = load;
runtimeSel.onchange = () => {
  renderMode();
  load();
};
scriptSel.onchange = () => {
  const p = premade();
  if (!p) return;
  const code = editor.code;
  const isExample = Object.values(EXAMPLE_SCRIPTS).includes(code);
  if (!isExample && !confirm("Replace your code with this example? Your current code will be lost.")) {
    scriptSel.value = p.script;
    return;
  }
  editor.setCode(EXAMPLE_SCRIPTS[scriptSel.value]!);
  flushSave();
};
$("run").onclick = run;
$("pause").onclick = () => send({ type: "pause" });
$("step").onclick = () => send({ type: "step" });
$("reset").onclick = load;
$("dbgContinue").onclick = () => debug("continue");
$("dbgInto").onclick = () => debug("stepInto");
$("dbgOver").onclick = () => debug("stepOver");
$("dbgOut").onclick = () => debug("stepOut");
$("clearBps").onclick = () => editor.clearBreakpoints();
$("stepBack").onclick = stepBack;
scrub.onpointerdown = () => (state.scrubbing = true);
scrub.onpointerup = () => (state.scrubbing = false);
scrub.oninput = () => (timelineLabel.textContent = `→ ${scrub.value} / ${state.maxTick}`);
scrub.onchange = () => {
  state.scrubbing = false;
  if (Number(scrub.value) !== state.snap?.tick || state.runState === "break") rewind(Number(scrub.value));
};
speedIn.oninput = () => {
  speedLabel.textContent = `${speedFromSlider()} t/s`;
  send({ type: "setSpeed", ticksPerSecond: speedFromSlider() });
};
// Hovering the field marks the plan rows of the drone or cell under the pointer (once per frame).
{
  let pending: { x: number; y: number } | null = null;
  let queued = false;
  const update = () => {
    queued = false;
    const p = pending;
    if (!planPanel.active && !renderer.highlight) return;
    const hover = p ? { drone: renderer.droneAt(p.x, p.y), cell: renderer.cellAt(p.x, p.y) } : null;
    renderer.highlight = planPanel.hoverField(hover);
  };
  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    pending = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (!queued) {
      queued = true;
      requestAnimationFrame(update);
    }
  });
  canvas.addEventListener("pointerleave", () => {
    pending = null;
    if (!queued) {
      queued = true;
      requestAnimationFrame(update);
    }
  });
}
canvas.onclick = (e) => {
  if (renderer.wasDrag(e)) return; // the end of a 3D camera drag, not a click
  const r = canvas.getBoundingClientRect();
  selectDrone(renderer.droneAt(e.clientX - r.left, e.clientY - r.top));
};

// ---------------------------------------------------------------- keyboard (Visual Studio style)

window.addEventListener(
  "keydown",
  (e) => {
    let handled = true;
    if (e.key === "F5" && e.shiftKey) load();
    else if (e.key === "F5") debug("continue");
    else if (e.key === "F6") send({ type: "pause" });
    else if (e.key === "F8" && e.shiftKey) stepBack();
    else if (e.key === "F8") send({ type: "step" });
    else if (e.key === "F10") debug("stepOver");
    else if (e.key === "F11" && e.shiftKey) debug("stepOut");
    else if (e.key === "F11") debug("stepInto");
    else if (e.key === "F9" && e.shiftKey) editor.openBreakpointMenuAtCursor();
    else if (e.key === "F9") editor.toggleBreakpointAtCursor();
    else if (e.code === "KeyF" && e.shiftKey && e.altKey && !e.ctrlKey && !e.metaKey && !e.repeat && (editor.view.hasFocus || !isTypingTarget(e.target))) void formatEditorCode();
    else if ((e.key === "v" || e.key === "V") && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && !isTypingTarget(e.target)) renderer.toggle();
    else if ((e.key === "Home" || e.key === "0") && renderer.mode === "3d" && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target)) renderer.resetView();
    else handled = false;
    if (handled) {
      e.preventDefault(); // F5 would reload, F11 would go full screen
      e.stopPropagation();
    }
  },
  { capture: true },
);
window.addEventListener("beforeunload", flushSave);

// ---------------------------------------------------------------- start-up

function frame(now: number) {
  renderer.draw(now);
  requestAnimationFrame(frame);
}

document.getElementById("brand")!.after(buildBadge());
speedLabel.textContent = `${speedFromSlider()} t/s`;
trackRangeFill(speedIn);
trackRangeFill(scrub);
// The hash wins; without one, the first unsolved level of the campaign.
applyRoute(parseHash(location.hash));
syncHash(false);
renderInspectorPanel();
renderDebugUi();
requestAnimationFrame(frame);

// For the headless smoke test and for poking around in the console.
// ---------------------------------------------------------------- debug report

declare const __APP_VERSION__: string;

async function debugReport(): Promise<void> {
  const context =
    ctx.kind === "level"
      ? { kind: "level", id: ctx.level.id, title: ctx.level.title }
      : ctx.kind === "premade"
        ? { kind: "premade", id: ctx.premade.id, title: ctx.premade.label }
        : { kind: "mine", id: ctx.sandbox.id, title: ctx.sandbox.name };
  const input = {
    app: __APP_VERSION__,
    route: location.search + location.hash,
    context,
    test: puzzle() ? testTitle(currentTests()[testIndex]!) : null,
    runState: state.runState,
    tick: state.snap?.tick ?? null,
    hash: state.hash,
    pause: state.pause,
    selected: state.selected,
    inspect: state.inspect,
    code: editor.code,
    codeMatchesLoaded: editor.code === state.loaded.source,
    breakpoints: editor.breakpoints,
    errors: state.errors,
    lastSubmit: lastResults,
    snapshot: state.snap,
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    userAgent: navigator.userAgent,
  };
  const text = buildDebugReport(input, new Date().toISOString());
  const name = reportFileName(input);
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    // Clipboard unavailable (permissions, insecure context): offer the download only.
  }
  toasts.show({
    id: "debug-report",
    kind: "info",
    title: copied ? "Debug report copied to the clipboard" : "Couldn't copy the debug report",
    body: copied ? "Paste it into your bug report, or download it as a file." : "Download it as a file instead.",
    actions: [{ label: "Download", onClick: () => downloadText(name, text) }],
    timeoutMs: 10000,
  });
}
$("debugReport").onclick = () => void debugReport();

(window as unknown as { swarm: unknown }).swarm = {
  state,
  editor,
  send,
  selectDrone,
  debug,
  rewind,
  load,
  navigate,
  levelPanel,
  planPanel,
  sandboxes,
  toasts,
  puzzles: PUZZLES,
  selectTest,
  debugReport,
  showTab,
  get dockTab() {
    return dockTab;
  },
  get ctx() {
    return ctx;
  },
  renderer,
  get puzzle() {
    return puzzle();
  },
  get testIndex() {
    return testIndex;
  },
};
