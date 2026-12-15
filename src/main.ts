// UI entry: wires the simulation worker to the canvas, the code editor, the
// debugger controls, the timeline and the inspector.
//
// Sections: levels and examples / DOM / state / worker / editor / actions /
// rendering / keyboard / start-up.

import fireflyLua from "../scripts/firefly.lua?raw";
import gatherLua from "../scripts/gather.lua?raw";
import infiniteLua from "../scripts/infinite_loop.lua?raw";
import memoryLua from "../scripts/memory_hog.lua?raw";
import { fireflyLevel, gatherLevel, sandboxLevel } from "./engine/levels";
import { describeCheckpoints } from "./engine/goals";
import { DEFAULT_TEST_SEED, implicitTest, type TestCase, testTitle } from "./engine/testcase";
import type { DroneInspect, LevelConfig, PauseInfo, WorldSnapshot } from "./engine/types";
import { LEVELS as PUZZLES, type Level } from "./levels/index";
import { ProgressStore } from "./levels/progress";
import { CodeStore } from "./ui/codeStore";
import { renderCrashReport } from "./ui/crashReport";
import { type ErrorGroup, errorsKey, groupErrors } from "./ui/diagnostics";
import { CodeEditor } from "./ui/editor";
import { describeOutcome } from "./ui/inspector";
import { h, renderInspector } from "./ui/inspectorView";
import { LevelPanel } from "./ui/levelpanel";
import type { TestResult } from "./verify/verify";
import { GridRenderer } from "./ui/renderer";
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

// ---------------------------------------------------------------- levels and examples

interface LevelEntry {
  /** Key for saved code (see ui/codeStore.ts). */
  id: string;
  label: string;
  make: () => LevelConfig;
  /** Mock-runtime program. */
  program: string;
  /** Default example script. */
  script: string;
}

const LEVELS: LevelEntry[] = [
  { id: "gather", label: "Gather (20)", make: () => gatherLevel(20), program: "gather", script: "gather" },
  { id: "gather", label: "Gather (100)", make: () => gatherLevel(100, { width: 60, height: 50 }), program: "gather", script: "gather" },
  { id: "gather", label: "Gather (500)", make: () => gatherLevel(500, { width: 120, height: 90 }), program: "gather", script: "gather" },
  { id: "firefly", label: "Firefly (20)", make: () => fireflyLevel(20), program: "firefly", script: "firefly" },
  {
    id: "firefly",
    label: "Firefly (60)",
    make: () => ({ ...fireflyLevel(60), width: 40, height: 28, spawn: { mode: "random_in_zone", zones: [{ x: 4, y: 4, w: 32, h: 20 }] } }),
    program: "firefly",
    script: "firefly",
  },
  { id: "sandbox", label: "Sandbox (20, walls)", make: () => sandboxLevel(20), program: "chaos", script: "gather" },
];
const PROGRAMS = ["gather", "firefly", "chaos", "diagonal", "busy", "hog", "noop"];
const SCRIPTS: Record<string, string> = { gather: gatherLua, firefly: fireflyLua, infinite_loop: infiniteLua, memory_hog: memoryLua };

// ---------------------------------------------------------------- DOM

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const levelSel = $<HTMLSelectElement>("level");
const programSel = $<HTMLSelectElement>("program");
const runtimeSel = $<HTMLSelectElement>("runtime");
const scriptSel = $<HTMLSelectElement>("script");
const testsEl = $<HTMLSpanElement>("tests");
const speedIn = $<HTMLInputElement>("speed");
const speedLabel = $<HTMLSpanElement>("speedLabel");
const inspectorEl = $<HTMLDivElement>("inspector");
const statusEl = $<HTMLDivElement>("status");
const scriptNote = $<HTMLSpanElement>("scriptNote");
const debugLocation = $<HTMLSpanElement>("debugLocation");
const problemsEl = $<HTMLDivElement>("problems");
const crashEl = $<HTMLDivElement>("crashReport");
const scrub = $<HTMLInputElement>("scrub");
const timelineLabel = $<HTMLSpanElement>("timelineLabel");
const debugGroup = $<HTMLDivElement>("debugGroup");

for (const [i, l] of LEVELS.entries()) levelSel.add(new Option(l.label, String(i)));
for (const p of PROGRAMS) programSel.add(new Option(p, p));
for (const s of Object.keys(SCRIPTS)) scriptSel.add(new Option(`${s}.lua`, s));
runtimeSel.value = DEFAULT_RUNTIME;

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
  lastRewind: null as { ms: number; resimulated: number; checkpointTick: number | null } | null,
  /** Source and level of the world the worker is running. */
  loaded: { source: "", levelIndex: -1 },
  limits: null as { instructionBudget: number; memoryCap: number } | null,
  errors: [] as ErrorGroup[],
  errorsKey: "",
  crashKey: "",
  scrubbing: false,
};

const level = () => LEVELS[Number(levelSel.value)]!;
/** The selected Act level (levels/), or null for the M1 sandbox demos. */
let puzzle: Level | null = null;
/** Puzzle levels always run real Lua. */
const runtimeKind = (): RuntimeKind => (puzzle ? "lua" : (runtimeSel.value as RuntimeKind));
/** Sandbox demos have one implicit test. Dev only: `?seed=N` overrides its seed (never shown in the UI). */
const devSeed = (() => {
  const v = new URLSearchParams(location.search).get("seed");
  return v !== null && /^\d+$/.test(v) ? Number(v) >>> 0 : null;
})();
/** Index of the test case shown in the live view, and the last Submit's per-test results for the active level. */
let testIndex = 0;
let lastResults: TestResult[] | null = null;
const currentTests = (): TestCase[] => (puzzle ? puzzle.tests : [implicitTest(devSeed ?? DEFAULT_TEST_SEED)]);
const codes = new CodeStore();
const progress = new ProgressStore();

// ---------------------------------------------------------------- worker

const renderer = new GridRenderer(canvas);
const worker = new Worker(new URL("./worker/worker.ts", import.meta.url), { type: "module" });
const send = (body: ToWorkerBody) => worker.postMessage(toWorker(body));

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.v !== PROTOCOL_VERSION) {
    state.message = { text: `worker protocol v${m.v}, UI expects v${PROTOCOL_VERSION}`, cls: "crash" };
    return renderStatus();
  }
  switch (m.type) {
    case "ready":
      state.message = m.loadErrors.length ? { text: `Script failed to load: ${m.loadErrors[0]!.message}`, cls: "crash" } : null;
      state.maxTick = 0;
      state.lastRewind = null;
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
  state.runState = m.state;
  state.tps = m.ticksPerSecond;
  state.hash = m.hash;
  state.maxTick = Math.max(state.maxTick, m.snapshot.tick);
  const o = describeOutcome(m.snapshot);
  if (o) state.message = o;
  else if (state.message && state.message.cls !== "crash") state.message = null;
  if (m.state !== "break" && state.pause) {
    state.pause = null;
    editor.setCurrentLine(null);
    renderer.pausedDrone = null;
  }
  updateErrors(m.snapshot);
  const crashKey = m.snapshot.outcome?.kind === "crash" ? `${m.snapshot.outcome.tick}` : "";
  if (crashKey !== state.crashKey) {
    state.crashKey = crashKey;
    renderCrashReport(crashEl, m.snapshot, {
      rewind: (t) => rewind(t),
      selectDrone,
      stepIntoAt: (t, id) => {
        rewind(t);
        selectDrone(id);
        send({ type: "debug", action: "stepInto", droneId: id });
      },
    });
  }
  renderTimeline();
  renderDebugUi();
}

function onDebugPaused(p: PauseInfo): void {
  showTab("inspector");
  state.pause = p;
  renderer.pausedDrone = p.droneId;
  state.selected = p.droneId;
  renderer.selected = p.droneId;
  editor.setCurrentLine(p.line);
  renderDebugUi();
}

// ---------------------------------------------------------------- editor

function persistKey(): string {
  return puzzle ? puzzle.id : level().id;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
const editor = new CodeEditor({
  parent: $("editor"),
  doc: "",
  onChange: (code) => {
    if (saveTimer) clearTimeout(saveTimer);
    const key = persistKey();
    saveTimer = setTimeout(() => codes.saveCode(key, code), 300);
    renderDebugUi();
  },
  onBreakpointsChange: (lines) => {
    codes.saveBreakpoints(persistKey(), lines);
    send({ type: "setBreakpoints", lines });
  },
});

/** Put the level's saved code (or its starter / example code) into the editor. */
function showLevelCode(): void {
  if (puzzle) {
    editor.setCode(codes.loadCode(puzzle.id) ?? puzzle.starterCode, codes.loadBreakpoints(puzzle.id));
    return;
  }
  const l = level();
  editor.setCode(codes.loadCode(l.id) ?? SCRIPTS[l.script]!, codes.loadBreakpoints(l.id));
  scriptSel.value = l.script;
  programSel.value = l.program;
}

// ---------------------------------------------------------------- puzzle levels and Submit

let verifyWorker: Worker | null = null;
let verifyRequest = 0;
let verifyLevel: Level | null = null;

function setSandboxControlsVisible(on: boolean): void {
  for (const e of [levelSel, runtimeSel, scriptSel]) e.closest("label")!.style.display = on ? "" : "none";
  $("programRow").style.display = on && runtimeKind() === "mock" ? "" : "none";
}

/** The test selector: "Test 1 … Test N" (labels as tooltips), coloured by the last Submit. Puzzle levels only. */
function renderTests(): void {
  if (!puzzle) return testsEl.replaceChildren();
  testsEl.replaceChildren(
    ...puzzle.tests.map((t, i) => {
      const r = lastResults?.[i];
      const b = Object.assign(document.createElement("button"), { textContent: t.name, title: r ? `${testTitle(t)}\nlast Submit: ${r.reason}` : testTitle(t) });
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(i === testIndex));
      b.className = [i === testIndex ? "active" : "", r ? (r.passed ? "passed" : "failed") : ""].join(" ").trim();
      b.onclick = () => selectTest(i);
      return b;
    }),
  );
}

/** Load test case `i` of the current level into the live view. */
function selectTest(i: number): void {
  testIndex = Math.max(0, Math.min(i, currentTests().length - 1));
  renderTests();
  load();
  renderStatus();
}

function selectPuzzle(l: Level | null): void {
  puzzle = l;
  setSandboxControlsVisible(!l);
  testIndex = 0;
  lastResults = null;
  renderTests();
  showLevelCode();
  load();
  showTab("level");
}

function submit(l: Level): void {
  if (!verifyWorker) {
    // A second worker, so verification never disturbs the live run.
    verifyWorker = new Worker(new URL("./worker/worker.ts", import.meta.url), { type: "module" });
    verifyWorker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.v !== PROTOCOL_VERSION) return levelPanel.verifyFailed(`worker protocol v${m.v}, UI expects v${PROTOCOL_VERSION}`);
      if (m.type === "verifyProgress" && m.requestId === verifyRequest) levelPanel.progressTest(m.result, m.index, m.total);
      else if (m.type === "verifyResult" && m.requestId === verifyRequest && verifyLevel) {
        const rec = progress.record(verifyLevel.id, m.report);
        if (verifyLevel === puzzle) {
          lastResults = m.report.tests;
          renderTests();
        }
        levelPanel.setProgress(progress.all());
        levelPanel.showResults(m.report, rec.progress.best, rec.improved);
      } else if (m.type === "error") levelPanel.verifyFailed(m.message);
    };
    verifyWorker.onerror = (e) => levelPanel.verifyFailed(e.message);
  }
  verifyLevel = l;
  const source = editor.code;
  codes.saveCode(l.id, source);
  levelPanel.verifying(l.tests.length);
  verifyWorker.postMessage(toWorker({ type: "verify", requestId: ++verifyRequest, level: l.config, source, tests: l.tests }));
}

const levelPanel = new LevelPanel($("levelPanel"), PUZZLES, {
  onSelect: selectPuzzle,
  onSubmit: submit,
  onResetCode: (l) => {
    codes.clearCode(l.id);
    editor.setCode(l.starterCode, editor.breakpoints);
    load();
  },
  onLoadTest: selectTest,
});
levelPanel.setProgress(progress.all());

// Right-hand tabs: the level panel and the inspector.
function showTab(tab: "level" | "inspector"): void {
  for (const t of ["level", "inspector"] as const) {
    $(`tab-${t}`).classList.toggle("active", t === tab);
    $(`pane-${t}`).hidden = t !== tab;
  }
}

function updateErrors(snap: WorldSnapshot): void {
  const groups = groupErrors(snap.drones);
  const key = errorsKey(groups);
  if (key === state.errorsKey) return;
  state.errorsKey = key;
  state.errors = groups;
  editor.setErrors(groups, selectDrone);
  problemsEl.replaceChildren(
    ...groups.map((g) => {
      const row = h(
        "div",
        { class: `problem ${g.kind === "budget" ? "warning" : "error"}`, title: `Drones: ${g.droneIds.join(", ")}` },
        h("span", { class: "where" }, g.line !== null ? `line ${g.line}` : "—"),
        h("span", { class: "what" }, `${g.droneIds.length} drone${g.droneIds.length === 1 ? "" : "s"}: ${g.message}`),
        h("span", { class: "muted" }, `${g.kind}, last tick ${g.lastTick}`),
      );
      row.onclick = () => {
        if (g.line !== null) editor.gotoLine(g.line);
        selectDrone(g.droneIds[0]!);
      };
      return row;
    }),
  );
}

// ---------------------------------------------------------------- actions

function speedFromSlider(): number {
  return Math.max(1, Math.round(10 ** ((Number(speedIn.value) / 100) * 3))); // 1 .. 1000 ticks/s, log scale
}

/** (Re)load the world with the editor's current code. */
function load(): void {
  const cfg = puzzle ? puzzle.config : level().make();
  const source = runtimeKind() === "mock" ? `mock:${programSel.value}` : editor.code;
  state.loaded = { source, levelIndex: Number(levelSel.value) };
  renderer.sideView = cfg.view === "side";
  state.limits = { instructionBudget: cfg.vm.instructionBudget, memoryCap: cfg.vm.memoryCap };
  state.message = null;
  state.pause = null;
  state.maxTick = 0;
  state.crashKey = "";
  editor.setCurrentLine(null);
  renderer.pausedDrone = null;
  send({ type: "setBreakpoints", lines: editor.breakpoints });
  const test = currentTests()[testIndex] ?? currentTests()[0]!;
  send({ type: "load", level: cfg, source, test, runtime: runtimeKind() });
  send({ type: "setSpeed", ticksPerSecond: speedFromSlider() });
  if (state.selected !== null) send({ type: "inspect", droneId: state.selected });
}

function codeModified(): boolean {
  return runtimeKind() === "lua" && editor.code !== state.loaded.source;
}

function run(): void {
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

function selectDrone(id: number | null): void {
  if (id !== null) showTab("inspector");
  state.selected = id;
  renderer.selected = id;
  send({ type: "inspect", droneId: id });
  if (id === null) {
    state.inspect = null;
    renderInspectorPanel();
  }
}

// ---------------------------------------------------------------- rendering

function renderStatus(): void {
  const parts: HTMLElement[] = [];
  const span = (text: string, cls = "") => Object.assign(document.createElement("span"), { textContent: text, className: cls });
  const s = state.snap;
  if (s) {
    if (puzzle) parts.push(span(testTitle(currentTests()[testIndex]!), "test-name"));
    parts.push(span(`tick ${s.tick}`), span(state.runState === "break" ? "PAUSED AT LINE" : state.runState, `state-${state.runState}`));
    parts.push(span(`${state.tps} t/s`), span(`${s.drones.length} drones`), span(`hash ${state.hash}`));
    if (s.goal.defined) parts.push(span(`goal ${s.goal.met ? "MET" : "not met"} (${s.goal.heldFor}/${s.goal.holdTicks})`));
    if (s.goal.checkpoints > 1) parts.push(span(`${s.goal.label ? `${s.goal.label}: ` : ""}${describeCheckpoints(s.goal)}`));
    const st = s.stats;
    if (st.errors || st.budgetEvents || st.memoryDeaths || st.fried) parts.push(span(`errors ${st.errors}  budget ${st.budgetEvents}  oom ${st.memoryDeaths}  fried ${st.fried}`));
  }
  if (state.message) parts.push(span(state.message.text, state.message.cls));
  statusEl.replaceChildren(...parts);
}

function renderDebugUi(): void {
  const p = state.pause;
  debugLocation.textContent = p ? `⏸ tick ${p.tick} · drone #${p.droneId} · line ${p.line} · ${p.reason} · depth ${p.depth}` : "";
  debugGroup.classList.toggle("active", !!p);
  const ended = state.runState === "ended";
  const mock = runtimeKind() === "mock";
  for (const id of ["dbgInto", "dbgOver", "dbgOut"]) $<HTMLButtonElement>(id).disabled = ended || mock;
  $<HTMLButtonElement>("dbgContinue").disabled = ended;
  $<HTMLButtonElement>("run").disabled = state.runState === "running" || ended;
  $<HTMLButtonElement>("pause").disabled = state.runState !== "running";
  $<HTMLButtonElement>("step").disabled = ended;
  scriptNote.textContent = mock ? "(the mock runtime ignores this code)" : codeModified() ? "modified: Reset (or Run from tick 0) to apply" : "";
}

function renderTimeline(): void {
  const tick = state.snap?.tick ?? 0;
  scrub.max = String(Math.max(state.maxTick, tick));
  if (!state.scrubbing) scrub.value = String(tick);
  const lr = state.lastRewind;
  const from = lr?.checkpointTick === null ? "" : ` from tick ${lr?.checkpointTick}`;
  const rw = lr ? ` · rewind: ${lr.resimulated} ticks${from} in ${lr.ms.toFixed(0)} ms` : "";
  timelineLabel.textContent = `tick ${tick} / ${state.maxTick}${rw}`;
  $<HTMLButtonElement>("stepBack").disabled = tick === 0 && state.runState !== "break";
}

function renderInspectorPanel(): void {
  renderInspector(inspectorEl, state.selected === null ? null : state.inspect, {
    snapshot: state.snap,
    limits: state.limits,
    onGotoLine: (line) => editor.gotoLine(line),
    onSelectDrone: selectDrone,
  });
}

// ---------------------------------------------------------------- controls

levelSel.onchange = () => {
  showLevelCode();
  load();
};
programSel.onchange = load;
runtimeSel.onchange = () => {
  $("programRow").style.display = runtimeKind() === "mock" ? "" : "none";
  load();
};
scriptSel.onchange = () => {
  const code = editor.code;
  const isExample = Object.values(SCRIPTS).includes(code);
  if (!isExample && !confirm("Replace your code with this example? Your current code will be lost.")) {
    scriptSel.value = level().script;
    return;
  }
  editor.setCode(SCRIPTS[scriptSel.value]!);
  codes.saveCode(persistKey(), editor.code);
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
$("stepBack").onclick = () => {
  const tick = state.snap?.tick ?? 0;
  rewind(state.runState === "break" ? tick : tick - 1); // mid-tick: back to the start of this tick
};
scrub.onpointerdown = () => (state.scrubbing = true);
scrub.onpointerup = () => (state.scrubbing = false);
scrub.oninput = () => (timelineLabel.textContent = `go to tick ${scrub.value} / ${state.maxTick}`);
scrub.onchange = () => {
  state.scrubbing = false;
  if (Number(scrub.value) !== state.snap?.tick || state.runState === "break") rewind(Number(scrub.value));
};
speedIn.oninput = () => {
  speedLabel.textContent = `${speedFromSlider()} t/s`;
  send({ type: "setSpeed", ticksPerSecond: speedFromSlider() });
};
canvas.onclick = (e) => {
  const r = canvas.getBoundingClientRect();
  const id = renderer.droneAt(e.clientX - r.left, e.clientY - r.top);
  selectDrone(id);
  if (id !== null) showTab("inspector");
};
$("tab-level").onclick = () => showTab("level");
$("tab-inspector").onclick = () => showTab("inspector");

// ---------------------------------------------------------------- keyboard (Visual Studio style)

window.addEventListener(
  "keydown",
  (e) => {
    let handled = true;
    if (e.key === "F5") debug("continue");
    else if (e.key === "F10") debug("stepOver");
    else if (e.key === "F11" && e.shiftKey) debug("stepOut");
    else if (e.key === "F11") debug("stepInto");
    else if (e.key === "F9") editor.toggleBreakpointAtCursor();
    else handled = false;
    if (handled) {
      e.preventDefault(); // F5 would reload, F11 would go full screen
      e.stopPropagation();
    }
  },
  { capture: true },
);

// ---------------------------------------------------------------- start-up

function frame(now: number) {
  renderer.draw(now);
  requestAnimationFrame(frame);
}

speedLabel.textContent = `${speedFromSlider()} t/s`;
$("programRow").style.display = runtimeKind() === "mock" ? "" : "none";
showTab("level");
showLevelCode();
load();
renderInspectorPanel();
renderDebugUi();
requestAnimationFrame(frame);

// For the headless smoke test and for poking around in the console.
(window as unknown as { swarm: unknown }).swarm = { state, editor, send, selectDrone, debug, rewind, load, levelPanel, puzzles: PUZZLES, selectTest, get puzzle() { return puzzle; }, get testIndex() { return testIndex; } };
