// Holds the 2D schematic and the 3D scene renderers behind one Renderer, with
// the 3D/2D toggle button in the viewport corner. The choice is remembered in
// the UI prefs; without WebGL it falls back to 2D (once, with a toast).
//
// Both views share the click target: the 2D canvas (#view) stays on top, made
// transparent while the 3D canvas underneath is shown, so main.ts's click
// handler works for either; hit-testing goes to the active renderer. In 3D the
// same canvas drives the camera (drag to orbit, right/shift drag to pan, wheel
// to zoom); a "reset view" button shows while the view is moved. A small
// "(x, y)" readout in the corner names the cell under the pointer, in either view.

import "./scene3d/scene3d.css";
import type { Cell, WorldSnapshot } from "../engine/types";
import type { Decal } from "../levels/schema";
import type { Highlight, Renderer } from "./rendererApi";
import { GridRenderer } from "./renderer";
import type { ScenePalette3D } from "./scene3d/palette";
import type { SceneRenderer } from "./scene3d/SceneRenderer";

export type ViewMode = "3d" | "2d";

export interface SwitchOptions {
  /** Initial mode (from the prefs). */
  mode: ViewMode;
  /** Persist a mode the player chose. */
  save(mode: ViewMode): void;
  /** Create the 3D renderer on a canvas (may load it lazily); reject if WebGL is unavailable. */
  create3d(canvas: HTMLCanvasElement): SceneRenderer | Promise<SceneRenderer>;
  /** Tell the player the 3D view is unavailable. */
  notify(message: string): void;
}

/** True when a key event comes from somewhere the player types (the code editor, inputs). */
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as { closest?: (sel: string) => unknown; isContentEditable?: boolean } | null;
  if (!el || typeof el.closest !== "function") return false;
  return !!el.isContentEditable || !!el.closest(".cm-editor, input, textarea, select, [contenteditable]");
}

export class RendererSwitch implements Renderer {
  readonly r2: GridRenderer;
  r3: SceneRenderer | null = null;
  private canvas3d: HTMLCanvasElement | null = null;
  private _mode: ViewMode = "2d";
  private failed = false;
  private loading: Promise<boolean> | null = null;
  private last: { snap: WorldSnapshot; glideMs: number } | null = null;
  private pad: Cell[] = [];
  private decals: Decal[] = [];
  private palette: ScenePalette3D | null = null;
  private readonly button: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  /** "(x, y)" of the cell under the pointer; hidden off the field. */
  readonly cellReadout: HTMLDivElement;
  private hoverAt: { x: number; y: number } | null = null;
  private hoverQueued = false;
  /** Where the last press on the view started (to tell a click from a camera drag). */
  private down: { x: number; y: number } | null = null;
  private _selected: number | null = null;
  private _paused: number | null = null;
  private _links = false;
  private _highlight: Highlight | null = null;
  private _insets = { top: 0, bottom: 0 };

  constructor(
    private readonly canvas2d: HTMLCanvasElement,
    private readonly opts: SwitchOptions,
  ) {
    this.r2 = new GridRenderer(canvas2d);
    this.button = document.createElement("button");
    this.button.id = "viewToggle";
    this.button.type = "button";
    this.button.className = "view-toggle";
    this.button.innerHTML = '<span data-mode="3d">3D</span><span data-mode="2d">2D</span>';
    this.button.onclick = () => this.toggle();
    this.resetButton = document.createElement("button");
    this.resetButton.id = "viewReset";
    this.resetButton.type = "button";
    this.resetButton.className = "view-reset";
    this.resetButton.title = "Reset the 3D view (Home)";
    this.resetButton.setAttribute("aria-label", this.resetButton.title);
    this.resetButton.innerHTML =
      '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8a4.5 4.5 0 1 0 1.4-3.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M4.6 1.8v3.2h3.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    this.resetButton.hidden = true;
    this.resetButton.onclick = () => this.resetView();
    this.cellReadout = document.createElement("div");
    this.cellReadout.id = "cellReadout";
    this.cellReadout.className = "cell-readout";
    this.cellReadout.title = "The cell under the pointer: (x, y), as pos() and plan() give them";
    this.cellReadout.hidden = true;
    canvas2d.parentElement?.append(this.button, this.resetButton, this.cellReadout);
    canvas2d.addEventListener("pointerdown", (e) => (this.down = { x: e.clientX, y: e.clientY }));
    canvas2d.addEventListener("pointermove", (e) => {
      const r = canvas2d.getBoundingClientRect();
      this.hover({ x: e.clientX - r.left, y: e.clientY - r.top });
    });
    canvas2d.addEventListener("pointerleave", () => this.hover(null));
    this.setMode(opts.mode, false);
  }

  get mode(): ViewMode {
    return this._mode;
  }

  /** The renderer drawing right now. */
  get active(): Renderer {
    return this._mode === "3d" && this.r3 ? this.r3 : this.r2;
  }

  toggle(): void {
    this.setMode(this._mode === "3d" ? "2d" : "3d", true);
  }

  setMode(mode: ViewMode, save: boolean): void {
    if (save) this.opts.save(mode);
    if (mode === "3d" && !this.r3) {
      if (this.failed) mode = "2d";
      else {
        // Load the 3D view (a separate chunk); meanwhile show neither, then switch.
        this.show("3d");
        void this.ensure3d().then((ok) => {
          if (this._mode === "3d") this.show(ok ? "3d" : "2d");
        });
        return;
      }
    }
    this.show(mode);
  }

  /** Back to the default 3D framing (level change, the reset button, Home). */
  resetView(): void {
    this.r3?.resetView();
  }

  /** True if this click ended a camera drag in the 3D view (so it should not select anything). */
  wasDrag(e: MouseEvent): boolean {
    const d = this.down;
    return this._mode === "3d" && !!this.r3 && !!d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4;
  }

  /** Update the cell readout for a pointer position (canvas-relative CSS px), once per frame. */
  private hover(p: { x: number; y: number } | null): void {
    this.hoverAt = p;
    if (this.hoverQueued) return;
    this.hoverQueued = true;
    requestAnimationFrame(() => {
      this.hoverQueued = false;
      this.syncReadout();
    });
  }

  private syncReadout(): void {
    const p = this.hoverAt;
    const c = p && !(this._mode === "3d" && !this.r3) ? this.active.cellAt(p.x, p.y) : null;
    this.cellReadout.hidden = !c;
    if (c) this.cellReadout.textContent = `(${c.x}, ${c.y})`;
  }

  private syncResetButton(): void {
    this.resetButton.hidden = !(this._mode === "3d" && this.r3?.viewChanged);
  }

  /** Resolves once the 3D renderer exists (true) or cannot be created (false). */
  ready(): Promise<boolean> {
    return this.loading ?? Promise.resolve(!!this.r3);
  }

  private show(mode: ViewMode): void {
    this._mode = mode;
    if (this.canvas3d) this.canvas3d.style.display = mode === "3d" ? "block" : "none";
    this.canvas2d.style.opacity = mode === "3d" ? "0" : "";
    this.button.dataset.mode = mode;
    this.button.title = mode === "3d" ? "3D view. Switch to the 2D schematic (V)" : "2D schematic. Switch to the 3D view (V)";
    this.button.setAttribute("aria-label", this.button.title);
    if (this.r3) this.r3.controlsEnabled = mode === "3d";
    this.syncResetButton();
    this.syncReadout();
  }

  /** Create the 3D renderer on first use. False (after one notice) if WebGL is unavailable. */
  private ensure3d(): Promise<boolean> {
    if (this.r3) return Promise.resolve(true);
    if (this.failed) return Promise.resolve(false);
    if (this.loading) return this.loading;
    const c = document.createElement("canvas");
    c.className = "view3d";
    c.style.display = "none";
    this.canvas2d.before(c);
    this.loading = (async () => {
      try {
        this.r3 = await this.opts.create3d(c);
      } catch (e) {
        c.remove();
        this.failed = true;
        this.button.disabled = true;
        this.opts.notify(`3D view unavailable (${e instanceof Error ? e.message : String(e)}); showing the 2D schematic.`);
        return false;
      } finally {
        this.loading = null;
      }
      this.adopt(c, this.r3);
      return true;
    })();
    return this.loading;
  }

  private adopt(c: HTMLCanvasElement, r: SceneRenderer): void {
    this.canvas3d = c;
    c.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault();
      if (this._mode === "3d") this.opts.notify("The 3D view lost its graphics context; showing the 2D schematic.");
      this.failed = true;
      r.dispose();
      this.r3 = null;
      c.remove();
      this.canvas3d = null;
      this.button.disabled = true;
      this.show("2d");
    });
    r.selected = this._selected;
    r.pausedDrone = this._paused;
    r.showLinks = this._links;
    r.highlight = this._highlight;
    r.insets = this._insets;
    r.setPad(this.pad);
    r.setDecals(this.decals);
    if (this.palette) r.setPalette(this.palette);
    if (this.last) r.push(this.last.snap, performance.now(), 1);
    r.onViewChange = () => {
      this.syncResetButton();
      if (this.hoverAt) this.hover(this.hoverAt); // the field moved under the pointer
    };
    r.attachControls(this.canvas2d);
    r.controlsEnabled = this._mode === "3d";
  }

  // ------------------------------------------------------------ Renderer

  push(snap: WorldSnapshot, now: number, glideMs: number): void {
    this.last = { snap, glideMs };
    this.r2.push(snap, now, glideMs);
    this.r3?.push(snap, now, glideMs);
  }

  draw(now: number): void {
    if (this._mode === "3d" && !this.r3) return; // still loading
    this.active.draw(now);
  }

  cellAt(px: number, py: number): Cell | null {
    return this.active.cellAt(px, py);
  }

  droneAt(px: number, py: number): number | null {
    return this.active.droneAt(px, py);
  }

  /**
   * Scene colours for the 3D view. To follow the theme module:
   *   renderer.setPalette(paletteFromTheme(currentTheme().scene));
   *   onThemeChange((t) => renderer.setPalette(paletteFromTheme(t.scene)));
   */
  setPalette(p: ScenePalette3D): void {
    this.palette = p;
    this.r3?.setPalette(p);
  }

  /** Launch pad cells for the loaded world (the 3D view draws them; snapshots don't carry them). */
  setPad(cells: readonly Cell[]): void {
    this.pad = [...cells];
    this.r3?.setPad(this.pad);
  }

  /** Floor scenery for the loaded level (LevelFile.decals; empty for none). Both views paint it. */
  setDecals(decals: readonly Decal[]): void {
    this.decals = [...decals];
    this.r2.setDecals(this.decals);
    this.r3?.setDecals(this.decals);
  }

  /** The 2D layout (tests use it to find cells on the 2D canvas). */
  layout() {
    return this.r2.layout();
  }

  private each(f: (r: Renderer) => void): void {
    f(this.r2);
    if (this.r3) f(this.r3);
  }

  get selected(): number | null {
    return this._selected;
  }
  set selected(v: number | null) {
    this._selected = v;
    this.each((r) => (r.selected = v));
  }
  get pausedDrone(): number | null {
    return this._paused;
  }
  set pausedDrone(v: number | null) {
    this._paused = v;
    this.each((r) => (r.pausedDrone = v));
  }
  get highlight(): Highlight | null {
    return this._highlight;
  }
  set highlight(v: Highlight | null) {
    this._highlight = v;
    this.each((r) => (r.highlight = v));
  }
  get showLinks(): boolean {
    return this._links;
  }
  set showLinks(v: boolean) {
    this._links = v;
    this.each((r) => (r.showLinks = v));
  }
  get insets(): { top: number; bottom: number } {
    return this._insets;
  }
  set insets(v: { top: number; bottom: number }) {
    this._insets = { ...v };
    this.each((r) => (r.insets = { ...v }));
  }
}
