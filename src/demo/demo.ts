// Demo mode: what a screen too small for the editor gets (src/entry.ts picks
// it; src/demo/detect.ts says when). An attract loop, like an arcade's demo:
// the field full screen, drones running the scenes of src/demo/scenes.ts, a
// new scene every minute (a short fade between), the title, a one-line pitch,
// the scene's caption and a link to open the full game anyway.
//
// It runs the world on the main thread (no worker, no editor) at each scene's
// tick rate, draws at most FPS frames a second, sways the 3D camera slowly
// (not with prefers-reduced-motion) and stops everything while the tab is
// hidden. The 3D view when WebGL works, else the 2D schematic.
//
// Test hooks: ?demo=1 forces demo mode, ?demoCycle=<ms> shortens the scene
// period, ?demoView=2d skips the 3D view, and window.swarmDemo reads the state and skips scenes.

import "./demo.css";
import { GridRenderer } from "../ui/renderer";
import type { Renderer } from "../ui/rendererApi";
import { paletteFromTheme } from "../ui/scene3d/palette";
import type { CameraPose, SceneRenderer } from "../ui/scene3d/SceneRenderer";
import { applyTheme, currentTheme } from "../ui/theme/index";
import { UiPrefsStore } from "../ui/uiPrefs";
import { SceneCycle, scenePeriod } from "./cycle";
import { forcedMode, startMode, withoutDemoParam } from "./detect";
import { ScenePlayer } from "./player";
import { DEMO_SCENES, type DemoScene } from "./scenes";
import { BLEND_MS, CameraSway, IDLE_MS } from "./sway";

/** Frame cap (battery). Drones glide between ticks, so this is plenty. */
const FPS = 30;
/** The 3D camera's sway: degrees each way, one full swing every SWAY_MS. */
const SWAY_DEG = 18;
const SWAY_MS = 50_000;
/** Zoom while swaying (the frustum is fitted at the home angle). */
const SWAY_ZOOM = 0.9;
/** Fade out, swap the scene, fade in: each half. */
const FADE_MS = 450;

export const PITCH = "A drone programming game. Best on a bigger screen.";
export const ESCAPE_LABEL = "Open the full game anyway";

interface DemoHooks {
  readonly scene: { index: number; id: string; title: string; runs: number; tick: number };
  readonly view: "3d" | "2d" | "loading";
  readonly paused: boolean;
  readonly frames: number;
  readonly interacting: boolean;
  /** The last snapshot shown. */
  readonly snapshot: unknown;
  next(): void;
}

declare global {
  interface Window {
    swarmDemo?: DemoHooks;
  }
}

export function startDemo(): void {
  const prefs = new UiPrefsStore();
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
  applyTheme();

  // ------------------------------------------------------------ DOM
  const root = document.createElement("div");
  root.id = "demo";
  root.className = "demo";
  root.innerHTML = `
    <div class="demo-stage"></div>
    <div class="demo-veil" aria-hidden="true"></div>
    <header class="demo-head">
      <h1 class="demo-title">SwarmGoals</h1>
      <p class="demo-pitch"></p>
    </header>
    <footer class="demo-foot">
      <div class="demo-caption"><div class="demo-scene-row"><button class="demo-nav demo-prev" type="button" aria-label="Previous scene">‹</button><span class="demo-scene-title" aria-live="polite"></span><button class="demo-nav demo-next" type="button" aria-label="Next scene">›</button></div><span class="demo-scene-line" aria-live="polite"></span></div>
      <div class="demo-dots" aria-hidden="true"></div>
      <a class="demo-escape" href="?demo=0"></a>
    </footer>`;
  const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const stage = q<HTMLDivElement>(".demo-stage");
  const veil = q<HTMLDivElement>(".demo-veil");
  const head = q<HTMLElement>(".demo-head");
  const foot = q<HTMLElement>(".demo-foot");
  const sceneTitle = q<HTMLSpanElement>(".demo-scene-title");
  const sceneLine = q<HTMLSpanElement>(".demo-scene-line");
  const dots = q<HTMLDivElement>(".demo-dots");
  const escape = q<HTMLAnchorElement>(".demo-escape");
  q<HTMLParagraphElement>(".demo-pitch").textContent = PITCH;
  escape.textContent = ESCAPE_LABEL;
  for (let i = 0; i < DEMO_SCENES.length; i++) dots.append(document.createElement("i"));
  document.body.append(root);

  // ------------------------------------------------------------ state
  let player: ScenePlayer | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let lastSnap: ReturnType<ScenePlayer["tick"]> | null = null;
  let stopped = false;
  const sway = new CameraSway({ amplitude: (SWAY_DEG * Math.PI) / 180, periodMs: SWAY_MS, idleMs: IDLE_MS, blendMs: BLEND_MS });

  // ------------------------------------------------------------ renderer: 3D if it can, else 2D
  let renderer: Renderer | null = null;
  let r3: SceneRenderer | null = null;
  let view: "3d" | "2d" | "loading" = "loading";
  const palette = () => paletteFromTheme(currentTheme().scene);

  const use2d = (): void => {
    const c = document.createElement("canvas");
    c.className = "demo-canvas";
    stage.replaceChildren(c);
    const r2 = new GridRenderer(c);
    r2.showAxes = false;
    renderer = r2;
    r3 = null;
    view = "2d";
    layoutInsets();
    if (lastSnap) r2.push(lastSnap, performance.now(), 1);
  };

  const ready = (async () => {
    if (new URLSearchParams(location.search).get("demoView") === "2d") return use2d(); // test hook: the fallback
    const c = document.createElement("canvas");
    c.className = "demo-canvas";
    stage.replaceChildren(c);
    try {
      const { SceneRenderer } = await import("../ui/scene3d/SceneRenderer");
      const r = new SceneRenderer(c);
      r.showAxes = false;
      r.setPalette(palette());
      // Touch: one finger orbits, two pinch to zoom and pan (OrbitControls); the sway waits for the player.
      r.attachControls(c);
      c.addEventListener("pointerdown", () => sway.pointerDown(performance.now()));
      for (const ev of ["pointerup", "pointercancel"]) c.addEventListener(ev, () => sway.pointerUp(performance.now()));
      c.addEventListener("pointermove", (e) => {
        if (e.buttons || e.pointerType === "touch") sway.input(performance.now());
      });
      c.addEventListener("wheel", () => sway.input(performance.now()), { passive: true });
      c.addEventListener("webglcontextlost", (ev) => {
        ev.preventDefault();
        r.dispose();
        if (!stopped) use2d();
      });
      renderer = r3 = r;
      view = "3d";
      layoutInsets();
    } catch {
      use2d();
    }
  })();

  // Keep the field clear of the title (top) and the caption (bottom).
  function layoutInsets(): void {
    if (!renderer) return;
    const top = head.getBoundingClientRect().bottom;
    const bottom = window.innerHeight - foot.getBoundingClientRect().top;
    // The 3D view keeps a band of sky over the field anyway (SceneRenderer's frameHeadroom): the title may sit in it.
    const sky = Math.min(150, Math.max(56, window.innerHeight * 0.15));
    renderer.insets = { top: Math.round(r3 ? Math.max(0, top - sky + 4) : top + 6), bottom: Math.round(bottom + 6) };
  }

  // ------------------------------------------------------------ the simulation
  /** Seeds differ between visits to a scene, so the loop doesn't repeat exactly. */
  const seedFor = (i: number) => 1 + i * 1000 + Math.floor(Math.random() * 1000);

  const push = (glideMs: number) => {
    if (!player) return;
    const snap = player.tick();
    const fresh = !lastSnap || snap.tick < lastSnap.tick || snap.tick === 0;
    lastSnap = snap;
    renderer?.push(snap, performance.now(), fresh ? 1 : glideMs);
  };

  const startTicking = () => {
    stopTicking();
    if (!player || stopped || document.hidden) return;
    const ms = 1000 / player.scene.tps;
    tickTimer = setInterval(() => push(ms), ms);
  };
  const stopTicking = () => {
    if (tickTimer !== null) clearInterval(tickTimer);
    tickTimer = null;
  };

  function play(scene: DemoScene, index: number): void {
    stopTicking();
    player?.dispose();
    player = new ScenePlayer(scene, seedFor(index));
    lastSnap = null;
    player.tick(); // tick 0 has every light off (actions only work in step()): show tick 1 at once
    push(1);
    sceneTitle.textContent = scene.title;
    sceneLine.textContent = scene.caption;
    root.dataset.scene = scene.id;
    dots.querySelectorAll("i").forEach((d, i) => d.classList.toggle("on", i === index));
    // a new scene starts from the home view, the sway in charge
    sway.reset();
    swayFrom = null;
    r3?.resetView();
    startTicking();
  }

  let fadeTimer: ReturnType<typeof setTimeout> | null = null;
  const show = (index: number) => {
    const scene = DEMO_SCENES[index]!;
    if (fadeTimer !== null) clearTimeout(fadeTimer);
    if (!player || reduced?.matches) return play(scene, index);
    veil.classList.add("on");
    fadeTimer = setTimeout(() => {
      fadeTimer = null;
      play(scene, index);
      veil.classList.remove("on");
    }, FADE_MS);
  };

  const cycle = new SceneCycle(DEMO_SCENES.length, scenePeriod(location.search), show);

  // ------------------------------------------------------------ frames
  let lastFrame = -Infinity;
  /** The player's camera pose when the sway took over again (it eases from there). */
  let swayFrom: CameraPose | null = null;
  let prevNow = 0;
  let frames = 0;
  let raf = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (now - lastFrame < 1000 / FPS - 2) return;
    const dt = prevNow ? Math.min(100, now - prevNow) : 0; // no jump after a pause
    prevNow = now;
    lastFrame = now;
    if (r3 && !reduced?.matches) {
      const f = sway.frame(now, dt);
      if (f) {
        if (f.resumed) swayFrom = r3.cameraPose();
        r3.setYaw(f.yaw, SWAY_ZOOM, swayFrom, f.blend);
        if (f.blend >= 1) swayFrom = null;
      }
    }
    renderer?.draw(now);
    frames++;
  };

  // ------------------------------------------------------------ page events
  const onVisibility = () => {
    if (document.hidden) {
      cycle.pause();
      stopTicking();
      cancelAnimationFrame(raf);
    } else {
      cycle.resume();
      startTicking();
      prevNow = 0;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
    }
  };
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  const onResize = () => {
    if (resizeTimer !== null) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      resizeTimer = null;
      layoutInsets();
      // Grown big enough (a tablet turned, a window widened): the full game, unless the URL forces demo mode.
      if (forcedMode(location.search) === null && startMode({ width: innerWidth, height: innerHeight, search: location.search, fullGame: false }) === "app") void leave();
    }, 250);
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", onResize);
  // Pinch and drag belong to the camera, so scenes are switched by buttons.
  q<HTMLButtonElement>(".demo-prev").addEventListener("click", () => cycle.prev());
  q<HTMLButtonElement>(".demo-next").addEventListener("click", () => cycle.next());
  escape.addEventListener("click", (e) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; // a new tab: the link does it
    e.preventDefault();
    prefs.update({ fullGame: true });
    void leave();
  });

  /** Tear demo mode down and start the full game in this page. */
  async function leave(): Promise<void> {
    if (stopped) return;
    stopped = true;
    cycle.stop();
    stopTicking();
    if (fadeTimer !== null) clearTimeout(fadeTimer);
    cancelAnimationFrame(raf);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("orientationchange", onResize);
    player?.dispose();
    player = null;
    await ready;
    r3?.dispose();
    r3 = null;
    renderer = null;
    root.remove();
    delete window.swarmDemo;
    document.documentElement.classList.remove("demo-mode");
    history.replaceState(history.state, "", location.pathname + withoutDemoParam(location.search) + location.hash);
    await import("../main");
  }

  window.swarmDemo = {
    /** The scene playing (during a fade, still the old one). */
    get scene() {
      const s = player?.scene ?? DEMO_SCENES[cycle.index]!;
      return { index: DEMO_SCENES.indexOf(s), id: s.id, title: s.title, runs: player?.runs ?? 0, tick: player?.tickCount ?? 0 };
    },
    get view() {
      return view;
    },
    get paused() {
      return cycle.paused;
    },
    get frames() {
      return frames;
    },
    /** The player has the 3D camera (the sway waits). */
    get interacting() {
      return sway.interacting(performance.now());
    },
    get snapshot() {
      return lastSnap;
    },
    next: () => cycle.next(),
  };

  void ready.then(() => {
    if (stopped) return;
    cycle.start(document.hidden);
    if (document.hidden) stopTicking();
    else raf = requestAnimationFrame(frame);
  });
}
