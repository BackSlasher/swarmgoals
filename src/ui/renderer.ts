// Canvas 2D grid renderer. Reads snapshots only; interpolates drone positions
// between the previous and current snapshot so movement glides.
//
// The grid is a horizontal plane seen from above: x grows to the right and y
// grows forward, away from the viewer. Row 0 (the launch pad in Act 1) is the
// near edge, so it is drawn at the bottom and y increases upwards on screen,
// for every level.
//
// This is the "schematic" view. Every colour comes from the theme's scene
// palette (currentTheme().scene, src/ui/theme/): a dark field with a faint
// grid, LEDs as glowing rounded squares, target tiles as dashed outlines in
// their colour (solid once a matching drone holds them), a neon crash burst.
// An x / y arrow pair starts just outside the origin corner, with a small
// "(0, 0)" label under its start (src/ui/axes.ts); the board leaves room for them.

import type { DroneSnapshot, WorldSnapshot } from "../engine/types";
import { ARROW_GAP, ARROW_HEAD, axisFontPx, type DrawnAxes, gutter2d, LABEL_GAP, ORIGIN_LABEL } from "./axes";
import { ATLAS_SLOT, animalAtlas, animalIndex, animalsOverride, atlasSlot, showAnimals } from "./animals";
import type { Decal } from "../levels/schema";
import { paintDecals } from "./decals";
import { type CellRect, commRangeRect, type Highlight, type Renderer } from "./rendererApi";
import { currentTheme, type ScenePalette } from "./theme/index";
import { LOST_FX_MS } from "./scene3d/timeline";

/** "#rrggbb" (or "#rrggbbaa") with its alpha replaced by `a` (0..1), as rgba(). */
export function withAlpha(hex: string, a: number): string {
  const h = hex.replace("#", "");
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
  return `rgba(${n(0)},${n(2)},${n(4)},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

const rgb = (c: readonly number[], a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
/** Perceived brightness 0..255 of an LED colour. */
const brightness = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

/** Where the grid sits on the canvas (CSS px): cell size, top-left corner, size in cells. */
export interface GridLayout {
  cell: number;
  ox: number;
  oy: number;
  width: number;
  height: number;
}

/** Screen y (CSS px) of the top edge of grid row `y`: y grows upwards on screen, row 0 at the bottom. */
export function rowTop(y: number, l: GridLayout): number {
  return l.oy + (l.height - 1 - y) * l.cell;
}

/** The grid cell under a canvas-relative CSS pixel position, or null off the grid. Inverse of rowTop(). */
export function cellAt(px: number, py: number, l: GridLayout): { x: number; y: number } | null {
  const x = Math.floor((px - l.ox) / l.cell);
  const y = l.height - 1 - Math.floor((py - l.oy) / l.cell);
  if (x < 0 || y < 0 || x >= l.width || y >= l.height) return null;
  return { x, y };
}

interface LostFx {
  id: number;
  start: number;
  /** Where it was drawn when it was lost (cells, fractional mid-glide). */
  at: { x: number; y: number };
  led: [number, number, number];
}

export class GridRenderer implements Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private cur: WorldSnapshot | null = null;
  private arrivedAt = 0;
  private glideMs = 100;
  private prevPos = new Map<number, { x: number; y: number }>();
  selected: number | null = null;
  /** Drone the debugger is paused at (drawn with an amber marker). */
  pausedDrone: number | null = null;
  /** Draw every comm link (busy; on in ?dev mode only). */
  showLinks = false;
  /** Plan rows hovered in the Briefing: their cells and drones get a soft ring. */
  highlight: Highlight | null = null;
  /** Space (CSS px) kept free at the top and bottom of the canvas for overlaid UI. */
  insets = { top: 0, bottom: 0 };
  /** Crash effect: burst at the crash cells, involved drones pulse red until the crash is gone. */
  private crashFx: { key: string; start: number; drones: Set<number> } | null = null;
  /** Drones the level just took out (LevelConfig.failures): each fades out with a small spark where it was. */
  private lostFx: LostFx[] = [];
  /** Bumped on every push(); part of the redraw signature. */
  private pushes = 0;
  /** What the last frame drew from; draw() skips a frame when nothing in it changed. */
  private lastSig = "";
  /** Toy animals on drones and assigned tiles: automatic, or forced with ?animals=on|off. */
  animals: "auto" | "on" | "off" = animalsOverride();
  /** The selected drone's comm range square as last drawn (cells), or null; read by tests. */
  drawnCommRange: CellRect | null = null;
  /** The origin label and arrows as last drawn, or null before the first frame; read by tests. */
  drawnAxes: DrawnAxes | null = null;
  /** The x / y arrows and the "(0, 0)" label (off in demo mode). */
  showAxes = true;
  /** Floor scenery from the level file, painted under everything on the field. */
  private decals: readonly Decal[] = [];
  /** How many decals the last frame painted; read by tests. */
  drawnDecals = 0;

  // layout (CSS pixels)
  private cell = 10;
  private ox = 0;
  private oy = 0;
  private rows = 0;

  /** Screen y (CSS px) of the top edge of grid row `y` (fractional for interpolation). Row 0 is at the bottom. */
  private rowTop(y: number): number {
    return rowTop(y, this.layout());
  }

  /** The current grid layout (CSS px), for the pure mapping helpers below. */
  layout(): GridLayout {
    return { cell: this.cell, ox: this.ox, oy: this.oy, width: this.cur?.width ?? 0, height: this.rows };
  }

  /** Honour prefers-reduced-motion: no pulsing or expanding rings, a steady crash marker instead. */
  private readonly reducedMotion: MediaQueryList | null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    this.ctx = ctx;
    this.reducedMotion = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  }

  private get still(): boolean {
    return this.reducedMotion?.matches ?? false;
  }

  /** A soft glow around what is drawn next (off when the palette has glow off or cells are tiny). */
  private glow(color: string, blur: number): void {
    const pal = currentTheme().scene;
    if (!pal.glow || this.cell < 8) return;
    this.ctx.shadowColor = color;
    this.ctx.shadowBlur = blur;
  }

  private noGlow(): void {
    this.ctx.shadowBlur = 0;
    this.ctx.shadowColor = "transparent";
  }

  private rr(x: number, y: number, w: number, h: number, r: number): void {
    const { ctx } = this;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
    else ctx.rect(x, y, w, h);
  }

  /** Stamp animal sticker `index` centred at (cx, cy), `size` CSS px wide. */
  private stamp(index: number, cx: number, cy: number, size: number, alpha = 1): void {
    const img = animalAtlas();
    if (!img) return;
    const { x, y } = atlasSlot(index);
    const a = this.ctx.globalAlpha;
    this.ctx.globalAlpha = alpha;
    this.ctx.drawImage(img, x, y, ATLAS_SLOT, ATLAS_SLOT, cx - size / 2, cy - size / 2, size, size);
    this.ctx.globalAlpha = a;
  }

  /** Animals: a sticker on each drone's top-left corner; on assigned tiles, the wanted animal
   *  (faint in the middle while empty, a small badge on the bottom-right corner once occupied,
   *  ringed in the crash colour when the wrong drone is there). */
  private drawAnimals(s: WorldSnapshot, pos: Map<number, { x: number; y: number }>, top: (y: number) => number, pal: ScenePalette, phase: "tiles" | "drones"): void {
    const { cell, ox, ctx } = this;
    if (cell < 14) return;
    const assigned = (s.goal.targets ?? []).filter((t) => t.drone !== undefined);
    if (!showAnimals(assigned.length > 0, this.animals)) return;
    const at = new Map<number, DroneSnapshot>();
    for (const d of s.drones) if (d.alive) at.set(d.y * s.width + d.x, d);
    if (phase === "tiles") {
      for (const t of assigned) if (!at.has(t.y * s.width + t.x)) this.stamp(animalIndex(t.drone!), ox + (t.x + 0.5) * cell, top(t.y) + 0.5 * cell, cell * 0.62, 0.55);
      return;
    }
    for (const d of s.drones) {
      const p = pos.get(d.id);
      if (!p) continue;
      this.stamp(animalIndex(d.id), ox + (p.x + 0.23) * cell, top(p.y) + 0.23 * cell, cell * 0.42);
    }
    for (const t of assigned) {
      const d = at.get(t.y * s.width + t.x);
      if (!d) continue;
      const cx = ox + (t.x + 0.8) * cell;
      const cy = top(t.y) + 0.8 * cell;
      this.stamp(animalIndex(t.drone!), cx, cy, cell * 0.36);
      if (d.id !== t.drone) {
        ctx.strokeStyle = pal.crash;
        ctx.lineWidth = Math.max(1.5, cell * 0.05);
        ctx.beginPath();
        ctx.arc(cx, cy, cell * 0.2, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  /** Feed a new snapshot. `glideMs` is how long to interpolate towards it. */
  push(snap: WorldSnapshot, now: number, glideMs: number): void {
    // Start the next glide from where drones are drawn right now, so a snapshot
    // arriving mid-glide doesn't make them jump.
    // A tick that doesn't advance (reset, reload, state-only update) snaps instead.
    const cur = this.cur;
    const sameWorld = !!cur && cur.width === snap.width && cur.drones.length === snap.drones.length && snap.tick > cur.tick;
    const from = new Map<number, { x: number; y: number }>();
    if (sameWorld) for (const d of cur.drones) from.set(d.id, this.drawnPos(d, now));
    // A drone lost since the last snapshot of this run fades out where it was drawn;
    // one already lost (a reload, a rewind) is simply gone.
    this.lostFx = sameWorld ? this.lostFx.filter((f) => now - f.start < LOST_FX_MS) : [];
    if (sameWorld) {
      for (const d of snap.drones) if (d.lost && !cur.drones[d.id]?.lost) this.lostFx.push({ id: d.id, start: now, at: from.get(d.id) ?? { x: d.x, y: d.y }, led: cur.drones[d.id]!.led });
    }
    this.prevPos = from;
    this.cur = snap;
    const o = snap.outcome;
    if (o?.kind === "crash") {
      const key = `${o.tick}:${snap.width}x${snap.height}`;
      if (this.crashFx?.key !== key) this.crashFx = { key, start: now, drones: new Set(o.crashes.flatMap((c) => c.drones)) };
    } else this.crashFx = null;
    this.arrivedAt = now;
    this.glideMs = Math.max(1, glideMs);
    this.pushes++;
  }

  /** Floor scenery for the loaded level (LevelFile.decals; empty for none). */
  setDecals(decals: readonly Decal[]): void {
    this.decals = [...decals];
  }

  /** Everything a still frame depends on. Mid-glide and crash pulses always redraw. */
  private signature(cssW: number, cssH: number, dpr: number): string {
    const fonts = typeof document !== "undefined" ? document.fonts?.status : "";
    return [this.pushes, cssW, cssH, dpr, this.selected, this.pausedDrone, this.showLinks, JSON.stringify(this.highlight), this.insets.top, this.insets.bottom, this.showAxes, this.animals, currentTheme().id, this.still, fonts, JSON.stringify(this.decals)].join("|");
  }

  private drawnPos(d: DroneSnapshot, now: number): { x: number; y: number } {
    const p = this.prevPos.get(d.id);
    if (!p) return { x: d.x, y: d.y };
    const a = Math.min(1, (now - this.arrivedAt) / this.glideMs);
    const e = a * a * (3 - 2 * a); // smoothstep
    return { x: p.x + (d.x - p.x) * e, y: p.y + (d.y - p.y) * e };
  }

  /** Map a canvas-relative CSS pixel position to a cell. */
  cellAt(px: number, py: number): { x: number; y: number } | null {
    if (!this.cur) return null;
    return cellAt(px, py, this.layout());
  }

  droneAt(px: number, py: number): number | null {
    const c = this.cellAt(px, py);
    if (!c || !this.cur) return null;
    return this.cur.drones.find((d) => !d.lost && d.x === c.x && d.y === c.y)?.id ?? null;
  }

  /** Selected drone's neighbours (and links when showLinks is on); the drone paused at in the debugger. */
  private drawDebugOverlay(
    s: WorldSnapshot,
    pos: Map<number, { x: number; y: number }>,
    center: (id: number) => readonly [number, number],
    cell: number,
  ): void {
    const { ctx, ox } = this;
    const pal = currentTheme().scene;
    const sel = this.selected;
    if (sel !== null && pos.has(sel)) {
      const nbs: number[] = [];
      for (let i = 0; i < s.links.length; i += 2) {
        if (s.links[i] === sel) nbs.push(s.links[i + 1]!);
        else if (s.links[i + 1] === sel) nbs.push(s.links[i]!);
      }
      // Highlight the neighbours themselves (no lines): a tinted fill plus a clear outline.
      if (this.showLinks) {
        const [sx, sy] = center(sel);
        ctx.strokeStyle = withAlpha(pal.link, 0.85);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (const id of nbs) {
          const [nx, ny] = center(id);
          ctx.moveTo(sx, sy);
          ctx.lineTo(nx, ny);
        }
        ctx.stroke();
      }
      const w = Math.max(1.5, Math.round(cell * 0.05));
      for (const id of nbs) {
        const p = pos.get(id);
        if (!p) continue;
        const x = ox + p.x * cell;
        const y = this.rowTop(p.y);
        ctx.fillStyle = withAlpha(pal.link, 0.12);
        this.rr(x, y, cell, cell, cell * 0.22);
        ctx.fill();
        ctx.strokeStyle = withAlpha(pal.link, 0.9);
        ctx.lineWidth = w;
        this.glow(pal.link, 5);
        this.rr(x + w / 2, y + w / 2, cell - w, cell - w, cell * 0.2);
        ctx.stroke();
        this.noGlow();
      }
    }
    const pd = this.pausedDrone;
    if (pd !== null && pos.has(pd)) {
      const p = pos.get(pd)!;
      ctx.strokeStyle = pal.paused;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 4]);
      ctx.lineCap = "round";
      this.glow(pal.paused, 8);
      this.rr(ox + p.x * cell - 3, this.rowTop(p.y) - 3, cell + 6, cell + 6, cell * 0.28);
      ctx.stroke();
      this.noGlow();
      ctx.setLineDash([]);
    }
  }

  draw(now: number): void {
    const { canvas, ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    // Draw on demand: a full redraw with glows is slow on software canvases, and
    // redrawing an unchanged frame 60 times a second starves the rest of the page.
    const fading = !this.still && this.lostFx.some((f) => now - f.start < LOST_FX_MS);
    const moving = now - this.arrivedAt <= this.glideMs || (!!this.crashFx && !this.still) || fading;
    const sig = `${moving}|${this.signature(cssW, cssH, dpr)}`; // the first still frame after a glide is drawn too
    if (!moving && sig === this.lastSig) return;
    this.lastSig = sig;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pal = currentTheme().scene;
    ctx.fillStyle = pal.background;
    ctx.fillRect(0, 0, cssW, cssH);
    const s = this.cur;
    if (!s) return;

    // Keep crash cells visible: one extra cell of margin when a drone flew off the map.
    const oob = !!s.crash?.some((c) => c.cells.some((p) => p.x < 0 || p.y < 0 || p.x >= s.width || p.y >= s.height));
    const m = oob ? 2 : 0;
    const availH = Math.max(40, cssH - this.insets.top - this.insets.bottom);
    // The axes take a small gutter left of and below the board; board and gutter are centred together.
    const gut = this.showAxes ? gutter2d() : { left: 0, bottom: 0 };
    const cell = Math.max(2, Math.floor(Math.min((cssW - 16 - gut.left) / (s.width + m), (availH - 16 - gut.bottom) / (s.height + m))));
    this.cell = cell;
    this.ox = Math.floor((cssW - cell * s.width + gut.left) / 2);
    this.oy = Math.floor(this.insets.top + (availH - cell * s.height - gut.bottom) / 2);
    this.rows = s.height;
    const { ox, oy } = this;
    const top = (y: number) => this.rowTop(y);

    // board: the field with a neon rim, then the grid
    const bw = cell * s.width;
    const bh = cell * s.height;
    const rim = Math.max(3, Math.min(10, cell * 0.25));
    ctx.strokeStyle = pal.fieldEdge;
    ctx.lineWidth = 2;
    this.glow(pal.fieldEdge, 14);
    this.rr(ox - rim, oy - rim, bw + 2 * rim, bh + 2 * rim, rim * 1.6);
    ctx.stroke();
    this.noGlow();
    ctx.fillStyle = pal.field;
    ctx.fill();
    if (cell >= 8) {
      ctx.strokeStyle = pal.gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x <= s.width; x++) {
        ctx.moveTo(ox + x * cell + 0.5, oy);
        ctx.lineTo(ox + x * cell + 0.5, oy + s.height * cell);
      }
      for (let y = 0; y <= s.height; y++) {
        ctx.moveTo(ox, oy + y * cell + 0.5);
        ctx.lineTo(ox + s.width * cell, oy + y * cell + 0.5);
      }
      ctx.stroke();
    }
    if (this.showAxes) this.drawAxes(s, rim, pal);
    else this.drawnAxes = null;

    // floor scenery (a clock dial...): faint paint under everything else on the field
    this.drawnDecals = 0;
    if (this.decals.length && cell >= 8) {
      const at = (x: number, y: number): [number, number] => [ox + (x + 0.5) * cell, top(y) + 0.5 * cell];
      paintDecals(ctx, this.decals, { at, cell, width: s.width, height: s.height, font: currentTheme().fonts.display }, { color: pal.axis, alpha: 0.55, glow: pal.glow ? Math.max(4, cell * 0.18) : 0 });
      this.drawnDecals = this.decals.length;
    }

    // the selected drone's comm range: a faint square under everything else on the field
    this.drawCommRange(s, now, top, pal);

    // obstacles
    ctx.fillStyle = pal.obstacle;
    const oi = Math.max(1, cell * 0.06);
    for (let i = 0; i < s.obstacles.length; i += 2) {
      this.rr(ox + s.obstacles[i]! * cell + oi, top(s.obstacles[i + 1]!) + oi, cell - 2 * oi, cell - 2 * oi, cell * 0.18);
      ctx.fill();
    }
    // pallets (the object layer): wooden crates, slats across
    if (s.pallets) this.drawPallets(s.pallets, top, pal);
    // stations (fixtures), the homes of shelves that are away, then resting shelves (drones drive under them)
    if (s.stations) this.drawStations(s, top, pal);
    if (s.shelves) this.drawShelves(s, top, pal, "floor");

    // the goal's ghost pixels and frame
    this.drawGoal(s, top, pal);
    this.drawAnimals(s, new Map(), top, pal, "tiles");

    // crash cells
    if (s.crash) {
      ctx.fillStyle = withAlpha(pal.crash, 0.25);
      ctx.strokeStyle = pal.crash;
      ctx.lineWidth = 2;
      for (const c of s.crash) {
        for (const p of c.cells) {
          this.rr(ox + p.x * cell + 1, top(p.y) + 1, cell - 2, cell - 2, cell * 0.18);
          ctx.fill();
          this.glow(pal.crash, 10);
          ctx.stroke();
          this.noGlow();
        }
      }
    }

    // Drones the level took out have vanished: no body, no label, no selection ring.
    const pos = new Map<number, { x: number; y: number }>();
    for (const d of s.drones) if (!d.lost) pos.set(d.id, this.drawnPos(d, now));
    const center = (id: number) => {
      const p = pos.get(id)!;
      return [ox + (p.x + 0.5) * cell, top(p.y) + 0.5 * cell] as const;
    };

    // comm links (off by default: too busy; the selected drone's neighbours are highlighted instead)
    if (this.showLinks) {
    ctx.strokeStyle = withAlpha(pal.link, 0.22);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < s.links.length; i += 2) {
      const [ax, ay] = center(s.links[i]!);
      const [bx, by] = center(s.links[i + 1]!);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();
    }

    // drones: LEDs as glowing rounded squares; dark bodies when the LED is off.
    // Ground robots (Act 2) sit on four wheels that peek out at the sides.
    const ground = s.chassis === "ground";
    const pad = Math.max(1, Math.floor(cell * 0.12));
    const r = cell * 0.2;
    for (const d of s.drones) {
      if (d.lost) continue;
      const p = pos.get(d.id)!;
      const x = ox + p.x * cell + pad;
      const y = top(p.y) + pad;
      const w = cell - 2 * pad;
      const crashed = this.crashFx?.drones.has(d.id) ?? false;
      const lit = d.alive && d.led[0] + d.led[1] + d.led[2] >= 30;
      if (ground) this.drawWheels(x, y, w, pal);
      this.rr(x, y, w, w, r);
      if (crashed) {
        const pulse = this.still ? 1 : 0.55 + 0.45 * Math.sin((now - this.crashFx!.start) / 140);
        ctx.fillStyle = withAlpha(pal.crash, 0.55 + 0.45 * pulse);
        this.glow(pal.crash, 6 + 10 * pulse);
        ctx.fill();
        this.noGlow();
        ctx.strokeStyle = pal.crash;
        ctx.lineWidth = 2;
        this.rr(x - 1, y - 1, w + 2, w + 2, r + 1);
        ctx.stroke();
      } else if (lit) {
        ctx.fillStyle = rgb(d.led);
        this.glow(rgb(d.led, 0.85), Math.max(6, cell * 0.45));
        ctx.fill();
        this.noGlow();
        // a soft highlight along the top edge, jelly-cube style
        if (w >= 12) {
          ctx.fillStyle = "rgba(255,255,255,0.28)";
          this.rr(x + w * 0.14, y + w * 0.12, w * 0.4, Math.max(2, w * 0.12), w * 0.06);
          ctx.fill();
        }
      } else {
        // a booting drone (not started yet) is drawn powered down: the dead body colour, a dashed edge
        const off = !d.alive || d.booting;
        ctx.fillStyle = off ? pal.droneDead : ground ? pal.lifter : pal.droneBody;
        ctx.fill();
        ctx.strokeStyle = off ? withAlpha(pal.droneEdge, 0.5) : pal.droneEdge;
        ctx.lineWidth = 1.5;
        if (d.booting) ctx.setLineDash([Math.max(2, w * 0.12), Math.max(2, w * 0.1)]);
        this.rr(x + 0.75, y + 0.75, w - 1.5, w - 1.5, r);
        ctx.stroke();
        if (d.booting) ctx.setLineDash([]);
      }
      if (!d.alive && w >= 6) {
        ctx.strokeStyle = pal.shadow;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x + w * 0.25, y + w * 0.25);
        ctx.lineTo(x + w * 0.75, y + w * 0.75);
        ctx.moveTo(x + w * 0.75, y + w * 0.25);
        ctx.lineTo(x + w * 0.25, y + w * 0.75);
        ctx.stroke();
      }
      if (d.lastError && d.alive && d.lastError.tick === s.tick) {
        ctx.strokeStyle = pal.paused;
        ctx.lineWidth = 1.5;
        this.rr(x - 1.5, y - 1.5, w + 3, w + 3, r + 1.5);
        ctx.stroke();
      }
      // where it was heading, on crash
      if (s.crash && (d.idx || d.idy) && s.crash.some((c) => c.drones.includes(d.id))) {
        const [cx, cy] = center(d.id);
        ctx.strokeStyle = pal.crash;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + d.idx * cell * 0.9, cy - d.idy * cell * 0.9);
        ctx.stroke();
      }
    }

    // over the drones: the legs of resting shelves (a drone under one shows between them)
    // and the shelves riding on drones
    if (s.shelves) {
      this.drawShelves(s, top, pal, "legs");
      this.drawCarried(s, pos, top, pal);
    }
    this.drawAnimals(s, pos, top, pal, "drones");
    this.drawLostFx(now, top, pal);
    this.drawCrashBurst(s, now, top, pal);
    this.drawDebugOverlay(s, pos, center, cell);
    this.drawHighlight(pos, top, pal);

    if (this.selected !== null && pos.has(this.selected)) {
      const p = pos.get(this.selected)!;
      ctx.strokeStyle = pal.selection;
      ctx.lineWidth = 2;
      ctx.setLineDash([Math.max(3, cell * 0.22), Math.max(2, cell * 0.14)]);
      ctx.lineCap = "round";
      this.glow(pal.selection, 8);
      this.rr(ox + p.x * cell - 2, top(p.y) - 2, cell + 4, cell + 4, cell * 0.26);
      ctx.stroke();
      this.noGlow();
      ctx.setLineDash([]);
    }

    this.drawGoalText(s, ox, oy, pal);

    if (cell >= 18) {
      const font = currentTheme().fonts.display;
      ctx.font = `600 ${Math.floor(cell * 0.42)}px ${font}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const d of s.drones) {
        if (d.lost) continue;
        const [cx, cy] = center(d.id);
        const lit = d.alive && d.led[0] + d.led[1] + d.led[2] >= 30;
        const painted = s.chassis === "ground" && d.alive && !d.booting; // a lifter's body is light
        ctx.fillStyle = (lit && brightness(d.led) > 110) || (!lit && painted) ? pal.labelOnLit : pal.labelOnDark;
        ctx.fillText(String(d.id), cx, cy + cell * 0.03);
      }
    }
  }

  /** Stations (fixtures): a glowing pad with an inner tray; a tick mark once an order has
   *  been picked there. And where a shelf that is away lives: a faint dashed outline with its name. */
  private drawStations(s: WorldSnapshot, top: (y: number) => number, pal: ScenePalette): void {
    const { ctx, cell, ox } = this;
    const st = s.stations!;
    for (let i = 0; i < st.length; i += 2) {
      const x = ox + st[i]! * cell;
      const y = top(st[i + 1]!);
      const inset = Math.max(1, cell * 0.06);
      ctx.fillStyle = withAlpha(pal.station, 0.22);
      this.rr(x + inset, y + inset, cell - 2 * inset, cell - 2 * inset, cell * 0.16);
      ctx.fill();
      ctx.strokeStyle = pal.station;
      ctx.lineWidth = Math.max(1.5, cell * 0.05);
      this.glow(pal.station, 10);
      ctx.stroke();
      this.noGlow();
      if (cell < 12) continue;
      // the picker's tray: a smaller square with chevrons pointing in
      const t = cell * 0.3;
      ctx.strokeStyle = withAlpha(pal.station, 0.8);
      ctx.lineWidth = Math.max(1, cell * 0.035);
      this.rr(x + cell / 2 - t / 2, y + cell / 2 - t / 2, t, t, t * 0.2);
      ctx.stroke();
    }
  }

  /** Shelves. "floor": each resting shelf as a rack seen from above (drawn under the drones),
   *  and, for a shelf away from home, a dashed outline of its home cell. "legs": the corner legs
   *  and name tag of resting shelves, over the drones, so a drone under a shelf reads as under it. */
  private drawShelves(s: WorldSnapshot, top: (y: number) => number, pal: ScenePalette, layer: "floor" | "legs"): void {
    const { ctx, cell, ox } = this;
    const inset = Math.max(1, cell * 0.05);
    const w = cell - 2 * inset;
    for (const sh of s.shelves!) {
      const away = sh.carriedBy !== null || sh.x !== sh.hx || sh.y !== sh.hy;
      if (layer === "floor" && away) {
        // its home: where it must be dropped to finish an order
        const hx = ox + sh.hx * cell + inset;
        const hy = top(sh.hy) + inset;
        ctx.strokeStyle = withAlpha(pal.shelf, 0.75);
        ctx.lineWidth = Math.max(1, cell * 0.04);
        ctx.setLineDash([Math.max(2, cell * 0.1), Math.max(2, cell * 0.08)]);
        this.rr(hx + 1, hy + 1, w - 2, w - 2, cell * 0.12);
        ctx.stroke();
        ctx.setLineDash([]);
        if (cell >= 16) this.shelfTag(sh.name, hx + w / 2, hy + w / 2, cell * 0.34, withAlpha(pal.shelf, 0.85), "center");
      }
      if (sh.carriedBy !== null) continue;
      const x = ox + sh.x * cell + inset;
      const y = top(sh.y) + inset;
      if (layer === "floor") {
        ctx.fillStyle = withAlpha(pal.shelf, 0.55);
        this.rr(x, y, w, w, cell * 0.12);
        ctx.fill();
        if (cell >= 10) {
          // boards: a cross dividing the rack into four bays
          ctx.strokeStyle = withAlpha(pal.shelf, 0.95);
          ctx.lineWidth = Math.max(1, cell * 0.04);
          ctx.beginPath();
          ctx.moveTo(x + w / 2, y + w * 0.12);
          ctx.lineTo(x + w / 2, y + w * 0.88);
          ctx.moveTo(x + w * 0.12, y + w / 2);
          ctx.lineTo(x + w * 0.88, y + w / 2);
          ctx.stroke();
          this.rr(x + 0.5, y + 0.5, w - 1, w - 1, cell * 0.12);
          ctx.stroke();
        }
      } else {
        // four legs at the corners, and the name in the top-left one's corner
        const lw = Math.max(2, cell * 0.12);
        ctx.fillStyle = pal.shelf;
        ctx.strokeStyle = withAlpha(pal.tread, 0.6);
        ctx.lineWidth = 1;
        for (const [lx, ly] of [[x, y], [x + w - lw, y], [x, y + w - lw], [x + w - lw, y + w - lw]] as const) {
          this.rr(lx, ly, lw, lw, lw * 0.3);
          ctx.fill();
          ctx.stroke();
        }
        if (cell >= 16) this.shelfTag(sh.name, x + w / 2, y + lw * 0.1, cell * 0.24, pal.labelOnDark, "top");
      }
    }
  }

  /** Shelves riding on drones: a brighter, smaller crate on top of the drone, with a soft shadow. */
  private drawCarried(s: WorldSnapshot, pos: Map<number, { x: number; y: number }>, top: (y: number) => number, pal: ScenePalette): void {
    const { ctx, cell, ox } = this;
    for (const sh of s.shelves!) {
      if (sh.carriedBy === null) continue;
      const p = pos.get(sh.carriedBy);
      if (!p) continue;
      const inset = cell * 0.2;
      const w = cell - 2 * inset;
      const x = ox + p.x * cell + inset;
      const y = top(p.y) + inset;
      ctx.fillStyle = withAlpha(pal.shadow, 0.55);
      this.rr(x + cell * 0.05, y + cell * 0.07, w, w, cell * 0.1);
      ctx.fill();
      ctx.fillStyle = pal.shelfCarried;
      this.glow(pal.shelfCarried, 8);
      this.rr(x, y, w, w, cell * 0.1);
      ctx.fill();
      this.noGlow();
      ctx.strokeStyle = withAlpha(pal.shelf, 0.9);
      ctx.lineWidth = Math.max(1, cell * 0.04);
      ctx.stroke();
      if (cell >= 16) this.shelfTag(sh.name, x + w / 2, y + w * 0.04, cell * 0.22, pal.labelOnLit, "top");
    }
  }

  /** A shelf's name: centred at (cx, cy), or hanging from cy ("top"). */
  private shelfTag(name: string, cx: number, cy: number, px: number, color: string, anchor: "center" | "top"): void {
    const { ctx } = this;
    ctx.font = `700 ${Math.max(8, Math.floor(px))}px ${currentTheme().fonts.display}`;
    ctx.textAlign = "center";
    ctx.textBaseline = anchor === "top" ? "top" : "middle";
    ctx.fillStyle = color;
    ctx.fillText(name, cx, cy);
  }

  /** Pallets: warm wooden crates, a little smaller than a wall block, with two slats across. */
  private drawPallets(cells: number[], top: (y: number) => number, pal: ScenePalette): void {
    const { ctx, cell, ox } = this;
    const inset = Math.max(1, cell * 0.12);
    const w = cell - 2 * inset;
    for (let i = 0; i < cells.length; i += 2) {
      const x = ox + cells[i]! * cell + inset;
      const y = top(cells[i + 1]!) + inset;
      ctx.fillStyle = pal.pallet;
      this.rr(x, y, w, w, cell * 0.1);
      ctx.fill();
      if (cell < 10) continue;
      ctx.strokeStyle = withAlpha(pal.tread, 0.55);
      ctx.lineWidth = Math.max(1, cell * 0.05);
      ctx.beginPath();
      for (const f of [1 / 3, 2 / 3]) {
        ctx.moveTo(x + w * 0.12, y + w * f);
        ctx.lineTo(x + w * 0.88, y + w * f);
      }
      ctx.stroke();
      this.rr(x + 0.5, y + 0.5, w - 1, w - 1, cell * 0.1);
      ctx.stroke();
    }
  }

  /** A ground robot's four wheels, drawn before its body so they peek out at the left and right. */
  private drawWheels(x: number, y: number, w: number, pal: ScenePalette): void {
    const { ctx } = this;
    const ww = Math.max(2, w * 0.2);
    const wh = Math.max(3, w * 0.3);
    ctx.fillStyle = pal.tread;
    ctx.strokeStyle = pal.droneEdge; // a light rim, so the dark wheels show on the dark floor
    ctx.lineWidth = 1;
    for (const wx of [x - ww * 0.6, x + w - ww * 0.4]) {
      for (const wy of [y + w * 0.08, y + w * 0.92 - wh]) {
        this.rr(wx, wy, ww, wh, ww * 0.35);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  /**
   * An x arrow and a y arrow from a dot just outside the origin corner, along
   * the near and left edges, and a small "(0, 0)" under the dot: off the
   * field, so it never covers a drone or a tile. Faint, in the theme's axis
   * colour, so they never compete with what is on the field.
   */
  private drawAxes(s: WorldSnapshot, rim: number, pal: ScenePalette): void {
    const { ctx, cell, ox } = this;
    const fonts = currentTheme().fonts;
    const f = axisFontPx(cell);
    const bottom = this.oy + s.height * cell;
    const ax = ox - rim - ARROW_GAP; // the arrows' start
    const ay = bottom + rim + ARROW_GAP;
    const lx = Math.min(cell * s.width, Math.max(36, Math.min(80, cell * 2.5)));
    const ly = Math.min(cell * s.height, Math.max(36, Math.min(80, cell * 2.5)));
    const head = ARROW_HEAD;
    const xTip = ox + lx;
    const yTip = bottom - ly;
    ctx.strokeStyle = ctx.fillStyle = withAlpha(pal.axis, 0.8);
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(xTip - head, ay);
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax, yTip + head);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ax, ay, 2, 0, Math.PI * 2);
    ctx.moveTo(xTip, ay);
    ctx.lineTo(xTip - head * 1.6, ay - head);
    ctx.lineTo(xTip - head * 1.6, ay + head);
    ctx.closePath();
    ctx.moveTo(ax, yTip);
    ctx.lineTo(ax - head, yTip + head * 1.6);
    ctx.lineTo(ax + head, yTip + head * 1.6);
    ctx.closePath();
    ctx.fill();
    ctx.font = `italic 700 ${f + 2}px ${fonts.display}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("x", xTip + 4, ay - 1);
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText("y", ax, yTip - 2);

    // "(0, 0)" under the arrows' start, its "(" just left of the dot
    ctx.font = `600 ${f}px ${fonts.ui}`;
    ctx.fillStyle = withAlpha(pal.axis, 0.7);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const lx0 = ax - 3;
    const ly0 = ay + LABEL_GAP;
    ctx.fillText(ORIGIN_LABEL, lx0, ly0);
    const w = ctx.measureText(ORIGIN_LABEL).width;
    this.drawnAxes = {
      origin: { px: lx0 + w / 2, py: ly0 + f / 2, w, h: f },
      arrows: { start: { px: ax, py: ay }, x: { px: xTip, py: ay }, y: { px: ax, py: yTip } },
    };
  }

  /** The selected (live) drone's comm range: a very light fill and a soft outline, following its glide. */
  private drawCommRange(s: WorldSnapshot, now: number, top: (y: number) => number, pal: ScenePalette): void {
    const d = this.selected === null ? undefined : s.drones.find((q) => q.id === this.selected);
    const p = d?.alive ? this.drawnPos(d, now) : null;
    const r = p ? commRangeRect(p.x, p.y, s.commRange, s.width, s.height) : null;
    this.drawnCommRange = r;
    if (!r) return;
    const { ctx, cell, ox } = this;
    const x = ox + r.x0 * cell;
    const y = top(r.y1); // the far row is the top edge on screen
    const w = (r.x1 - r.x0 + 1) * cell;
    const h = (r.y1 - r.y0 + 1) * cell;
    ctx.fillStyle = withAlpha(pal.commRange, 0.07);
    this.rr(x, y, w, h, cell * 0.3);
    ctx.fill();
    const lw = Math.max(1, Math.min(2, cell * 0.06));
    ctx.strokeStyle = withAlpha(pal.commRange, 0.4);
    ctx.lineWidth = lw;
    ctx.setLineDash([]);
    this.rr(x + lw / 2, y + lw / 2, w - lw, h - lw, cell * 0.28);
    ctx.stroke();
  }

  /** The plan hover: a soft solid ring (and faint fill) on each cell, a ring around each drone. */
  private drawHighlight(pos: Map<number, { x: number; y: number }>, top: (y: number) => number, pal: ScenePalette): void {
    const h = this.highlight;
    if (!h) return;
    const { ctx, cell, ox } = this;
    const w = Math.max(1.5, cell * 0.06);
    ctx.setLineDash([]);
    for (const c of h.cells) {
      const x = ox + c.x * cell;
      const y = top(c.y);
      ctx.fillStyle = withAlpha(pal.selection, 0.1);
      this.rr(x + 1, y + 1, cell - 2, cell - 2, cell * 0.2);
      ctx.fill();
      ctx.strokeStyle = withAlpha(pal.selection, 0.75);
      ctx.lineWidth = w;
      this.glow(pal.selection, 6);
      this.rr(x + w / 2, y + w / 2, cell - w, cell - w, cell * 0.2);
      ctx.stroke();
      this.noGlow();
    }
    for (const id of h.drones) {
      const p = pos.get(id);
      if (!p) continue;
      ctx.strokeStyle = withAlpha(pal.selection, 0.9);
      ctx.lineWidth = 2;
      this.glow(pal.selection, 8);
      this.rr(ox + p.x * cell - 3, top(p.y) - 3, cell + 6, cell + 6, cell * 0.3);
      ctx.stroke();
      this.noGlow();
    }
  }

  /** A lost drone (LOST_FX_MS): its body, in its last LED colour, shrinks and fades
   *  while a few short sparks fly out. Brief on purpose: the show goes on.
   *  With reduced motion it simply vanishes. */
  private drawLostFx(now: number, top: (y: number) => number, pal: ScenePalette): void {
    if (this.still) return;
    const { ctx, cell, ox } = this;
    for (const f of this.lostFx) {
      const a = (now - f.start) / LOST_FX_MS;
      if (a < 0 || a >= 1) continue;
      const cx = ox + (f.at.x + 0.5) * cell;
      const cy = top(f.at.y) + 0.5 * cell;
      const lit = f.led[0] + f.led[1] + f.led[2] >= 30;
      const body = lit ? rgb(f.led) : pal.droneBody;
      const w = (cell - 2 * Math.max(1, Math.floor(cell * 0.12))) * (1 - 0.7 * a);
      ctx.globalAlpha = 1 - a;
      ctx.fillStyle = body;
      this.glow(lit ? rgb(f.led, 0.85) : pal.spark, Math.max(4, cell * 0.35 * (1 - a)));
      this.rr(cx - w / 2, cy - w / 2, w, w, w * 0.25);
      ctx.fill();
      this.noGlow();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = withAlpha(pal.spark, 1 - a);
      ctx.lineWidth = Math.max(1.5, cell * 0.06);
      ctx.lineCap = "round";
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2 + 0.5;
        const r0 = cell * (0.25 + a * 0.55);
        const r1 = r0 + cell * 0.22 * (1 - a);
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      }
      ctx.stroke();
    }
  }

  /** Expanding rings and sparks at the crash cells (about 1.4 s), then a slow pulse ring. */
  private drawCrashBurst(s: WorldSnapshot, now: number, top: (y: number) => number, pal: ScenePalette): void {
    const fx = this.crashFx;
    if (!fx || !s.crash) return;
    const { ctx, cell, ox } = this;
    // Reduced motion: one steady ring instead of the burst and the pulse.
    const t = this.still ? -1 : now - fx.start;
    // Burst at the root causes; drones blocked behind them only pulse red.
    const roots = s.crash.filter((c) => c.reason !== "blocked");
    for (const c of roots.length ? roots : s.crash) {
      for (const p of c.cells) {
        const cx = ox + (p.x + 0.5) * cell;
        const cy = top(p.y) + 0.5 * cell;
        if (t < 0) {
          ctx.strokeStyle = withAlpha(pal.crash, 0.8);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, cell * 1.1, 0, Math.PI * 2);
          ctx.stroke();
        } else if (t < 1400) {
          for (let k = 0; k < 3; k++) {
            const a = (t - k * 180) / 900;
            if (a <= 0 || a >= 1) continue;
            ctx.strokeStyle = withAlpha(k === 1 ? pal.crash2 : pal.crash, 1 - a);
            ctx.lineWidth = Math.max(1.5, cell * 0.18 * (1 - a));
            ctx.beginPath();
            ctx.arc(cx, cy, cell * (0.4 + a * 2.6), 0, Math.PI * 2);
            ctx.stroke();
          }
          const a = Math.min(1, t / 700);
          ctx.strokeStyle = withAlpha(pal.spark, 1 - a);
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (let k = 0; k < 10; k++) {
            const ang = (k / 10) * Math.PI * 2 + 0.3;
            const r0 = cell * (0.3 + a * 1.2);
            const r1 = r0 + cell * 0.5 * (1 - a);
            ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
            ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
          }
          ctx.stroke();
        } else {
          const a = ((t - 1400) % 1600) / 1600;
          ctx.strokeStyle = withAlpha(pal.crash, 0.6 * (1 - a));
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, cell * (0.6 + a * 1.2), 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
  }

  /** Target cells of the current keyframe as tiles in their colours (colourless ones in a neutral; dashed while waiting, solid once held), plus the frame. */
  private drawGoal(s: WorldSnapshot, top: (y: number) => number, pal: ScenePalette): void {
    const g = s.goal;
    const { ctx, cell, ox } = this;
    if (g.frame) {
      ctx.strokeStyle = withAlpha(pal.text, 0.25);
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      const y0 = top(g.frame.y + g.frame.h - 1); // the frame's far row is its top edge on screen
      ctx.strokeRect(ox + g.frame.x * cell + 0.5, y0 + 0.5, g.frame.w * cell - 1, g.frame.h * cell - 1);
      ctx.setLineDash([]);
    }
    if (!g.targets) return;
    // A tile is "held" when a live drone sits on it showing (about) its colour, or any
    // LED on a colourless tile (and, on an assigned tile, it is the right drone).
    const close = (t: { x: number; y: number; color?: readonly number[]; drone?: number }) => {
      for (const d of s.drones) {
        if (!d.alive || d.x !== t.x || d.y !== t.y) continue;
        if (t.drone !== undefined && d.id !== t.drone) return false;
        const c = t.color;
        if (!c || Math.abs(d.led[0] - c[0]!) + Math.abs(d.led[1] - c[1]!) + Math.abs(d.led[2] - c[2]!) < 48) return true;
      }
      return false;
    };
    // Colourless tiles take the neutral of the drone labels on dark bodies.
    const tint = (c: readonly number[] | undefined, a: number) => (c ? rgb(c, a) : withAlpha(pal.labelOnDark, a));
    const gh = pal.ghost;
    const inset = Math.max(1.5, cell * 0.1);
    const lw = Math.max(1.25, cell * gh.lineWidth);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const t of g.targets) {
      const x = ox + t.x * cell + inset;
      const y = top(t.y) + inset;
      const w = cell - 2 * inset;
      const solid = close(t);
      this.rr(x, y, w, w, cell * 0.14);
      ctx.fillStyle = tint(t.color, solid ? 0.4 : gh.fillAlpha);
      ctx.fill();
      ctx.strokeStyle = tint(t.color, gh.strokeAlpha);
      ctx.lineWidth = lw;
      ctx.setLineDash(solid || cell < 8 ? [] : [Math.max(2, cell * gh.dash[0]), Math.max(2, cell * gh.dash[1])]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  /** Keyframe and checkpoint progress, top-left of the board. */
  private drawGoalText(s: WorldSnapshot, ox: number, oy: number, pal: ScenePalette): void {
    const g = s.goal;
    if (!g.defined) return;
    const done = g.checkpoint >= g.checkpoints;
    const frame = g.checkpoints > 1 ? `keyframe ${Math.min(g.keyframe + 1, g.checkpoints)}/${g.checkpoints}${g.label ? ` "${g.label}"` : ""}  ` : "";
    const cp = `checkpoint ${g.checkpoint}/${g.checkpoints}${g.checkpoint > 0 ? ` at tick ${g.checkpointTicks[g.checkpoint - 1]}` : ""}`;
    const hold = done ? "" : `  hold ${g.heldFor}/${g.holdTicks}`;
    const orders = g.orders ? `orders ${g.orders.filter((o) => o.done).length}/${g.orders.length} done` : null;
    const { ctx } = this;
    ctx.font = `500 12px ${currentTheme().fonts.ui}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = done ? pal.textDone : g.met ? pal.textMet : pal.text;
    ctx.fillText((done ? "✓ " : "") + frame + (orders ?? cp + hold), ox + 6, oy + 6);
  }
}
