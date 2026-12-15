// Canvas 2D grid renderer. Reads snapshots only; interpolates drone positions
// between the previous and current snapshot so movement glides.
//
// The grid is a horizontal plane seen from above: x grows to the right and y
// grows forward, away from the viewer. Row 0 (the launch pad in Act 1) is the
// near edge, so it is drawn at the bottom and y increases upwards on screen,
// for every level.

import type { DroneSnapshot, WorldSnapshot } from "../engine/types";
import type { Renderer } from "./rendererApi";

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
  /** Space (CSS px) kept free at the top and bottom of the canvas for overlaid UI. */
  insets = { top: 0, bottom: 0 };
  /** Crash effect: burst at the crash cells, involved drones pulse red until the crash is gone. */
  private crashFx: { key: string; start: number; drones: Set<number> } | null = null;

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

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    this.ctx = ctx;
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
    this.prevPos = from;
    this.cur = snap;
    const o = snap.outcome;
    if (o?.kind === "crash") {
      const key = `${o.tick}:${snap.width}x${snap.height}`;
      if (this.crashFx?.key !== key) this.crashFx = { key, start: now, drones: new Set(o.crashes.flatMap((c) => c.drones)) };
    } else this.crashFx = null;
    this.arrivedAt = now;
    this.glideMs = Math.max(1, glideMs);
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
    return this.cur.drones.find((d) => d.x === c.x && d.y === c.y)?.id ?? null;
  }

  /** Selected drone's neighbours (and links when showLinks is on); the drone paused at in the debugger. */
  private drawDebugOverlay(
    s: WorldSnapshot,
    pos: Map<number, { x: number; y: number }>,
    center: (id: number) => readonly [number, number],
    cell: number,
  ): void {
    const { ctx, ox } = this;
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
        ctx.strokeStyle = "rgba(120,190,255,0.85)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (const id of nbs) {
          const [nx, ny] = center(id);
          ctx.moveTo(sx, sy);
          ctx.lineTo(nx, ny);
        }
        ctx.stroke();
      }
      const w = Math.max(2, Math.round(cell * 0.08));
      for (const id of nbs) {
        const p = pos.get(id);
        if (!p) continue;
        const x = ox + p.x * cell;
        const y = this.rowTop(p.y);
        ctx.fillStyle = "rgba(120,190,255,0.18)";
        ctx.fillRect(x, y, cell, cell);
        ctx.strokeStyle = "rgba(120,190,255,0.95)";
        ctx.lineWidth = w;
        ctx.strokeRect(x + w / 2, y + w / 2, cell - w, cell - w);
      }
    }
    const pd = this.pausedDrone;
    if (pd !== null && pos.has(pd)) {
      const p = pos.get(pd)!;
      ctx.strokeStyle = "#f0b72f";
      ctx.lineWidth = 2.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(ox + p.x * cell - 3, this.rowTop(p.y) - 3, cell + 6, cell + 6);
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
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0d1117";
    ctx.fillRect(0, 0, cssW, cssH);
    const s = this.cur;
    if (!s) return;

    // Keep crash cells visible: one extra cell of margin when a drone flew off the map.
    const oob = !!s.crash?.some((c) => c.cells.some((p) => p.x < 0 || p.y < 0 || p.x >= s.width || p.y >= s.height));
    const m = oob ? 2 : 0;
    const availH = Math.max(40, cssH - this.insets.top - this.insets.bottom);
    const cell = Math.max(2, Math.floor(Math.min((cssW - 16) / (s.width + m), (availH - 16) / (s.height + m))));
    this.cell = cell;
    this.ox = Math.floor((cssW - cell * s.width) / 2);
    this.oy = Math.floor(this.insets.top + (availH - cell * s.height) / 2);
    this.rows = s.height;
    const { ox, oy } = this;
    const top = (y: number) => this.rowTop(y);

    // board + grid
    ctx.fillStyle = "#161b22";
    ctx.fillRect(ox, oy, cell * s.width, cell * s.height);
    if (cell >= 8) {
      ctx.strokeStyle = "rgba(255,255,255,0.05)";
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

    // obstacles
    ctx.fillStyle = "#4b5563";
    for (let i = 0; i < s.obstacles.length; i += 2) ctx.fillRect(ox + s.obstacles[i]! * cell, top(s.obstacles[i + 1]!), cell, cell);

    // the goal's ghost pixels and frame
    this.drawGoal(s, top);

    // crash cells
    if (s.crash) {
      ctx.fillStyle = "rgba(255,40,40,0.35)";
      ctx.strokeStyle = "#ff3b3b";
      ctx.lineWidth = 2;
      for (const c of s.crash) {
        for (const p of c.cells) {
          ctx.fillRect(ox + p.x * cell, top(p.y), cell, cell);
          ctx.strokeRect(ox + p.x * cell + 1, top(p.y) + 1, cell - 2, cell - 2);
        }
      }
    }

    const pos = new Map<number, { x: number; y: number }>();
    for (const d of s.drones) pos.set(d.id, this.drawnPos(d, now));
    const center = (id: number) => {
      const p = pos.get(id)!;
      return [ox + (p.x + 0.5) * cell, top(p.y) + 0.5 * cell] as const;
    };

    // comm links (off by default: too busy; the selected drone's neighbours are highlighted instead)
    if (this.showLinks) {
    ctx.strokeStyle = "rgba(120,170,255,0.12)";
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

    // drones
    const pad = Math.max(1, Math.floor(cell * 0.12));
    for (const d of s.drones) {
      const p = pos.get(d.id)!;
      const x = ox + p.x * cell + pad;
      const y = top(p.y) + pad;
      const w = cell - 2 * pad;
      const crashed = this.crashFx?.drones.has(d.id) ?? false;
      if (crashed) {
        const pulse = 0.55 + 0.45 * Math.sin((now - this.crashFx!.start) / 140);
        ctx.fillStyle = `rgba(255,${Math.round(40 + 40 * pulse)},${Math.round(40 + 30 * pulse)},${(0.65 + 0.35 * pulse).toFixed(3)})`;
      } else if (d.alive) {
        const [r, g, b] = d.led;
        ctx.fillStyle = r + g + b < 30 ? "#30363d" : `rgb(${r},${g},${b})`;
      } else {
        ctx.fillStyle = "#555";
      }
      ctx.fillRect(x, y, w, w);
      if (crashed) {
        ctx.strokeStyle = "#ff3b3b";
        ctx.lineWidth = 2;
        ctx.strokeRect(x - 1, y - 1, w + 2, w + 2);
      }
      if (!d.alive && w >= 6) {
        ctx.strokeStyle = "#222";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x + 2, y + 2);
        ctx.lineTo(x + w - 2, y + w - 2);
        ctx.moveTo(x + w - 2, y + 2);
        ctx.lineTo(x + 2, y + w - 2);
        ctx.stroke();
      }
      if (d.lastError && d.alive && d.lastError.tick === s.tick) {
        ctx.strokeStyle = "#f0b72f";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x - 1, y - 1, w + 2, w + 2);
      }
      // where it was heading, on crash
      if (s.crash && (d.idx || d.idy) && s.crash.some((c) => c.drones.includes(d.id))) {
        const [cx, cy] = center(d.id);
        ctx.strokeStyle = "#ff8080";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + d.idx * cell * 0.9, cy - d.idy * cell * 0.9);
        ctx.stroke();
      }
    }

    this.drawCrashBurst(s, now, top);
    this.drawDebugOverlay(s, pos, center, cell);

    if (this.selected !== null && pos.has(this.selected)) {
      const p = pos.get(this.selected)!;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + p.x * cell - 1, top(p.y) - 1, cell + 2, cell + 2);
    }

    this.drawGoalText(s, ox, oy);

    if (cell >= 18) {
      ctx.fillStyle = "rgba(0,0,0,0.75)";
      ctx.font = `${Math.floor(cell * 0.4)}px monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const d of s.drones) {
        const [cx, cy] = center(d.id);
        ctx.fillText(String(d.id), cx, cy);
      }
    }
  }

  /** Expanding rings and sparks at the crash cells (about 1.4 s), then a slow pulse ring. */
  private drawCrashBurst(s: WorldSnapshot, now: number, top: (y: number) => number): void {
    const fx = this.crashFx;
    if (!fx || !s.crash) return;
    const { ctx, cell, ox } = this;
    const t = now - fx.start;
    // Burst at the root causes; drones blocked behind them only pulse red.
    const roots = s.crash.filter((c) => c.reason !== "blocked");
    for (const c of roots.length ? roots : s.crash) {
      for (const p of c.cells) {
        const cx = ox + (p.x + 0.5) * cell;
        const cy = top(p.y) + 0.5 * cell;
        if (t < 1400) {
          for (let k = 0; k < 3; k++) {
            const a = (t - k * 180) / 900;
            if (a <= 0 || a >= 1) continue;
            ctx.strokeStyle = `rgba(255,${120 - k * 30},60,${(1 - a).toFixed(3)})`;
            ctx.lineWidth = Math.max(1.5, cell * 0.18 * (1 - a));
            ctx.beginPath();
            ctx.arc(cx, cy, cell * (0.4 + a * 2.6), 0, Math.PI * 2);
            ctx.stroke();
          }
          const a = Math.min(1, t / 700);
          ctx.strokeStyle = `rgba(255,210,120,${(1 - a).toFixed(3)})`;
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
          ctx.strokeStyle = `rgba(255,59,59,${(0.6 * (1 - a)).toFixed(3)})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, cell * (0.6 + a * 1.2), 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
  }

  /** Target cells of the current keyframe as faint ghost pixels in their colours, plus the frame. */
  private drawGoal(s: WorldSnapshot, top: (y: number) => number): void {
    const g = s.goal;
    const { ctx, cell, ox } = this;
    if (g.frame) {
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      const y0 = top(g.frame.y + g.frame.h - 1); // the frame's far row is its top edge on screen
      ctx.strokeRect(ox + g.frame.x * cell + 0.5, y0 + 0.5, g.frame.w * cell - 1, g.frame.h * cell - 1);
      ctx.setLineDash([]);
    }
    if (!g.targets) return;
    for (const t of g.targets) {
      const [r, gr, b] = t.color;
      const x = ox + t.x * cell;
      const y = top(t.y);
      ctx.fillStyle = `rgba(${r},${gr},${b},0.18)`;
      ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
      ctx.strokeStyle = `rgba(${r},${gr},${b},0.55)`;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 1.5, y + 1.5, cell - 3, cell - 3);
    }
  }

  /** Keyframe and checkpoint progress, top-left of the board. */
  private drawGoalText(s: WorldSnapshot, ox: number, oy: number): void {
    const g = s.goal;
    if (!g.defined) return;
    const done = g.checkpoint >= g.checkpoints;
    const frame = g.checkpoints > 1 ? `keyframe ${Math.min(g.keyframe + 1, g.checkpoints)}/${g.checkpoints}${g.label ? ` "${g.label}"` : ""}  ` : "";
    const cp = `checkpoint ${g.checkpoint}/${g.checkpoints}${g.checkpoint > 0 ? ` at tick ${g.checkpointTicks[g.checkpoint - 1]}` : ""}`;
    const hold = done ? "" : `  hold ${g.heldFor}/${g.holdTicks}`;
    const { ctx } = this;
    ctx.font = "12px monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = done ? "#56d364" : g.met ? "#f0b72f" : "#8b949e";
    ctx.fillText(frame + cp + hold, ox + 4, oy + 4);
  }
}
