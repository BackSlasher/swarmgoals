// UI entry: controls, worker wiring, render loop.

import fireflyLua from "../scripts/firefly.lua?raw";
import gatherLua from "../scripts/gather.lua?raw";
import infiniteLua from "../scripts/infinite_loop.lua?raw";
import memoryLua from "../scripts/memory_hog.lua?raw";
import { fireflyLevel, gatherLevel, sandboxLevel } from "./engine/levels";
import type { LevelConfig, WorldSnapshot } from "./engine/types";
import { describeCheckpoints } from "./engine/goals";
import { LEVELS as PUZZLES, type Level } from "./levels/index";
import { ProgressStore } from "./levels/progress";
import { describeOutcome, formatInspect } from "./ui/inspector";
import { LevelPanel } from "./ui/levelpanel";
import { GridRenderer } from "./ui/renderer";
import { DEFAULT_RUNTIME, type FromWorker, PROTOCOL_VERSION, type RunState, type RuntimeKind, type ToWorkerBody, toWorker } from "./worker/protocol";

const LEVELS: { label: string; make: () => LevelConfig; program: string; script: string }[] = [
  { label: "Gather (20)", make: () => gatherLevel(20), program: "gather", script: "gather" },
  { label: "Gather (100)", make: () => gatherLevel(100, { width: 60, height: 50 }), program: "gather", script: "gather" },
  { label: "Gather (500)", make: () => gatherLevel(500, { width: 120, height: 90 }), program: "gather", script: "gather" },
  { label: "Firefly (20)", make: () => fireflyLevel(20), program: "firefly", script: "firefly" },
  { label: "Firefly (60)", make: () => ({ ...fireflyLevel(60), width: 40, height: 28, spawn: { mode: "random_in_zone", zones: [{ x: 4, y: 4, w: 32, h: 20 }] } }), program: "firefly", script: "firefly" },
  { label: "Sandbox (20, walls)", make: () => sandboxLevel(20), program: "chaos", script: "gather" },
];
const PROGRAMS = ["gather", "firefly", "chaos", "diagonal", "busy", "hog", "noop"];
const SCRIPTS: Record<string, string> = { gather: gatherLua, firefly: fireflyLua, infinite_loop: infiniteLua, memory_hog: memoryLua };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const levelSel = $<HTMLSelectElement>("level");
const programSel = $<HTMLSelectElement>("program");
const runtimeSel = $<HTMLSelectElement>("runtime");
const scriptSel = $<HTMLSelectElement>("script");
const sourceTa = $<HTMLTextAreaElement>("source");
const seedIn = $<HTMLInputElement>("seed");
const speedIn = $<HTMLInputElement>("speed");
const speedLabel = $<HTMLSpanElement>("speedLabel");
const inspectorEl = $<HTMLDivElement>("inspector");
const statusEl = $<HTMLDivElement>("status");
const scriptNote = $<HTMLSpanElement>("scriptNote");

for (const [i, l] of LEVELS.entries()) levelSel.add(new Option(l.label, String(i)));
for (const p of PROGRAMS) programSel.add(new Option(p, p));
for (const s of Object.keys(SCRIPTS)) scriptSel.add(new Option(`${s}.lua`, s));
runtimeSel.value = DEFAULT_RUNTIME;

const renderer = new GridRenderer(canvas);
const worker = new Worker(new URL("./worker/worker.ts", import.meta.url), { type: "module" });
const send = (body: ToWorkerBody) => worker.postMessage(toWorker(body));

let snap: WorldSnapshot | null = null;
let runState: RunState = "idle";
let tps = 10;
let hash = "";
let message: { text: string; cls: string } | null = null;
let selected: number | null = null;

function speedFromSlider(): number {
  return Math.max(1, Math.round(10 ** ((Number(speedIn.value) / 100) * 3))); // 1 .. 1000 ticks/s, log scale
}

// ---------------------------------------------------------------- puzzle levels (M2)
// `puzzle` is the selected Act level, or null for the M1 sandbox controls.
let puzzle: Level | null = null;
const progress = new ProgressStore();
let verifyWorker: Worker | null = null;
let verifyRequest = 0;
let verifyLevel: Level | null = null;

function setSandboxControlsVisible(on: boolean) {
  for (const e of [levelSel, runtimeSel]) e.closest("label")!.style.display = on ? "" : "none";
  scriptSel.style.display = on ? "" : "none";
}

function selectPuzzle(level: Level | null) {
  puzzle = level;
  setSandboxControlsVisible(!level);
  updateRuntimeUi();
  if (level) {
    sourceTa.value = progress.loadCode(level.id) ?? level.starterCode;
    seedIn.value = String(level.testSeeds[0]);
  } else selectLevel();
  load();
}

function submit(level: Level) {
  if (!verifyWorker) {
    // A second worker, so verification never disturbs the live run.
    verifyWorker = new Worker(new URL("./worker/worker.ts", import.meta.url), { type: "module" });
    verifyWorker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === "verifyProgress" && m.requestId === verifyRequest) levelPanel.progressSeed(m.result, m.index, m.total);
      else if (m.type === "verifyResult" && m.requestId === verifyRequest && verifyLevel) {
        const rec = progress.record(verifyLevel.id, m.report);
        levelPanel.setProgress(progress.all());
        levelPanel.showResults(m.report, rec.progress.best, rec.improved);
      } else if (m.type === "error") levelPanel.verifyFailed(m.message);
    };
    verifyWorker.onerror = (e) => levelPanel.verifyFailed(e.message);
  }
  verifyLevel = level;
  progress.saveCode(level.id, sourceTa.value);
  levelPanel.verifying(level.testSeeds.length);
  verifyWorker.postMessage(toWorker({ type: "verify", requestId: ++verifyRequest, level: level.config, source: sourceTa.value, seeds: level.testSeeds }));
}

const levelPanel = new LevelPanel($("levelPanel"), PUZZLES, {
  onSelect: selectPuzzle,
  onSubmit: submit,
  onResetCode: (level) => {
    progress.clearCode(level.id);
    sourceTa.value = level.starterCode;
    load();
  },
});
levelPanel.setProgress(progress.all());

function updateRuntimeUi() {
  const mock = !puzzle && (runtimeSel.value as RuntimeKind) === "mock";
  $("programRow").style.display = mock ? "" : "none";
  scriptNote.textContent = mock ? "(not used by the mock runtime)" : "";
}

function selectLevel() {
  const l = LEVELS[Number(levelSel.value)]!;
  programSel.value = l.program;
  scriptSel.value = l.script;
  sourceTa.value = SCRIPTS[l.script]!;
}

function load() {
  const l = LEVELS[Number(levelSel.value)]!;
  const runtime = puzzle ? "lua" : (runtimeSel.value as RuntimeKind);
  const source = runtime === "mock" ? `mock:${programSel.value}` : sourceTa.value;
  const seed = Number(seedIn.value) >>> 0;
  const level = puzzle ? puzzle.config : l.make();
  if (puzzle) progress.saveCode(puzzle.id, source);
  renderer.sideView = level.view === "side";
  message = null;
  send({ type: "load", level, source, seed, runtime });
  send({ type: "setSpeed", ticksPerSecond: speedFromSlider() });
  if (selected !== null) send({ type: "inspect", droneId: selected });
}

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.v !== PROTOCOL_VERSION) {
    message = { text: `worker protocol v${m.v}, UI expects v${PROTOCOL_VERSION}`, cls: "crash" };
    return;
  }
  switch (m.type) {
    case "ready":
      message = m.loadErrors.length ? { text: `Script failed to load: ${m.loadErrors[0]!.message}`, cls: "crash" } : null;
      break;
    case "snapshot": {
      const glide = m.state === "running" ? Math.max(16, 1000 / m.ticksPerSecond) : 120;
      renderer.push(m.snapshot, performance.now(), glide);
      snap = m.snapshot;
      runState = m.state;
      tps = m.ticksPerSecond;
      hash = m.hash;
      const o = describeOutcome(m.snapshot);
      if (o) message = o;
      break;
    }
    case "inspectResult":
      inspectorEl.textContent = formatInspect(m.drone);
      break;
    case "runEnded":
      break; // the snapshot that precedes it carries the outcome
    case "error":
      message = { text: `Error: ${m.message}`, cls: "crash" };
      break;
  }
  renderStatus();
};
worker.onerror = (e) => {
  message = { text: `Worker failed: ${e.message}`, cls: "crash" };
  renderStatus();
};

function renderStatus() {
  const parts: string[] = [];
  if (snap) {
    parts.push(`tick ${snap.tick}`, `${runState}`, `${tps} t/s`, `${snap.drones.length} drones`, `hash ${hash}`);
    if (snap.goal.defined) parts.push(`goal ${snap.goal.met ? "MET" : "not met"} (${snap.goal.heldFor}/${snap.goal.holdTicks})`);
    if (snap.goal.checkpoints > 1) parts.push(`${snap.goal.label ? `${snap.goal.label}: ` : ""}${describeCheckpoints(snap.goal)}`);
    const st = snap.stats;
    if (st.errors || st.budgetEvents || st.memoryDeaths || st.fried) parts.push(`errors ${st.errors}  budget ${st.budgetEvents}  oom ${st.memoryDeaths}  fried ${st.fried}`);
  }
  statusEl.replaceChildren(...parts.map((p) => Object.assign(document.createElement("span"), { textContent: p })));
  if (message) statusEl.append(Object.assign(document.createElement("span"), { textContent: message.text, className: message.cls }));
}

levelSel.onchange = () => {
  selectLevel();
  load();
};
programSel.onchange = load;
runtimeSel.onchange = () => {
  updateRuntimeUi();
  load();
};
scriptSel.onchange = () => {
  sourceTa.value = SCRIPTS[scriptSel.value]!;
};
$("load").onclick = load;
$("run").onclick = () => send({ type: "run" });
$("pause").onclick = () => send({ type: "pause" });
$("step").onclick = () => send({ type: "step" });
$("reset").onclick = () => {
  message = null;
  send({ type: "reset" });
};
speedIn.oninput = () => {
  speedLabel.textContent = `${speedFromSlider()} t/s`;
  send({ type: "setSpeed", ticksPerSecond: speedFromSlider() });
};
canvas.onclick = (e) => {
  const r = canvas.getBoundingClientRect();
  selected = renderer.droneAt(e.clientX - r.left, e.clientY - r.top);
  renderer.selected = selected;
  send({ type: "inspect", droneId: selected });
  if (selected === null) inspectorEl.textContent = "No drone selected.";
};

function frame(now: number) {
  renderer.draw(now);
  requestAnimationFrame(frame);
}

speedLabel.textContent = `${speedFromSlider()} t/s`;
selectLevel();
updateRuntimeUi();
load();
requestAnimationFrame(frame);
