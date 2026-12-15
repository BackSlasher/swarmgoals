// Canvas 2D grid renderer. Reads snapshots only; interpolates drone positions
// between the previous and current snapshot so movement glides.

import type { DroneSnapshot, WorldSnapshot } from "../engine/types";

export class GridRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private cur: WorldSnapshot | null = null;
  private arrivedAt = 0;
  private glideMs = 100;
  private prevPos = new Map<number, { x: number; y: number }>();
  selected: number | null = null;
  /** Drone the debugger is paused at (drawn with an amber marker). */
  pausedDrone: number | null = null;

  // layout (CSS pixels)
  private cell = 10;
  private ox = 0;
  private oy = 0;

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
    const x = Math.floor((px - this.ox) / this.cell);
    const y = Math.floor((py - this.oy) / this.cell);
    if (x < 0 || y < 0 || x >= this.cur.width || y >= this.cur.height) return null;
    return { x, y };
  }

  droneAt(px: number, py: number): number | null {
    const c = this.cellAt(px, py);
    if (!c || !this.cur) return null;
    return this.cur.drones.find((d) => d.x === c.x && d.y === c.y)?.id ?? null;
  }

  /** Selected drone's comm links and neighbours; the drone paused at in the debugger. */
  private drawDebugOverlay(
    s: WorldSnapshot,
    pos: Map<number, { x: number; y: number }>,
    center: (id: number) => readonly [number, number],
    cell: number,
  ): void {
    const { ctx, ox, oy } = this;
    const sel = this.selected;
    if (sel !== null && pos.has(sel)) {
      const nbs: number[] = [];
      for (let i = 0; i < s.links.length; i += 2) {
        if (s.links[i] === sel) nbs.push(s.links[i + 1]!);
        else if (s.links[i + 1] === sel) nbs.push(s.links[i]!);
      }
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
      ctx.strokeStyle = "rgba(120,190,255,0.9)";
      ctx.lineWidth = 1;
      for (const id of nbs) {
        const p = pos.get(id);
        if (p) ctx.strokeRect(ox + p.x * cell + 0.5, oy + p.y * cell + 0.5, cell - 1, cell - 1);
      }
    }
    const pd = this.pausedDrone;
    if (pd !== null && pos.has(pd)) {
      const p = pos.get(pd)!;
      ctx.strokeStyle = "#f0b72f";
      ctx.lineWidth = 2.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(ox + p.x * cell - 3, oy + p.y * cell - 3, cell + 6, cell + 6);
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

    const cell = Math.max(2, Math.floor(Math.min((cssW - 8) / s.width, (cssH - 8) / s.height)));
    this.cell = cell;
    this.ox = Math.floor((cssW - cell * s.width) / 2);
    this.oy = Math.floor((cssH - cell * s.height) / 2);
    const { ox, oy } = this;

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
    for (let i = 0; i < s.obstacles.length; i += 2) ctx.fillRect(ox + s.obstacles[i]! * cell, oy + s.obstacles[i + 1]! * cell, cell, cell);

    // crash cells
    if (s.crash) {
      ctx.fillStyle = "rgba(255,40,40,0.35)";
      ctx.strokeStyle = "#ff3b3b";
      ctx.lineWidth = 2;
      for (const c of s.crash) {
        for (const p of c.cells) {
          ctx.fillRect(ox + p.x * cell, oy + p.y * cell, cell, cell);
          ctx.strokeRect(ox + p.x * cell + 1, oy + p.y * cell + 1, cell - 2, cell - 2);
        }
      }
    }

    const pos = new Map<number, { x: number; y: number }>();
    for (const d of s.drones) pos.set(d.id, this.drawnPos(d, now));
    const center = (id: number) => {
      const p = pos.get(id)!;
      return [ox + (p.x + 0.5) * cell, oy + (p.y + 0.5) * cell] as const;
    };

    // comm links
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

    // drones
    const pad = Math.max(1, Math.floor(cell * 0.12));
    for (const d of s.drones) {
      const p = pos.get(d.id)!;
      const x = ox + p.x * cell + pad;
      const y = oy + p.y * cell + pad;
      const w = cell - 2 * pad;
      if (d.alive) {
        const [r, g, b] = d.led;
        ctx.fillStyle = r + g + b < 30 ? "#30363d" : `rgb(${r},${g},${b})`;
      } else {
        ctx.fillStyle = "#555";
      }
      ctx.fillRect(x, y, w, w);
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
        ctx.lineTo(cx + d.idx * cell * 0.9, cy + d.idy * cell * 0.9);
        ctx.stroke();
      }
    }

    this.drawDebugOverlay(s, pos, center, cell);

    if (this.selected !== null && pos.has(this.selected)) {
      const p = pos.get(this.selected)!;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + p.x * cell - 1, oy + p.y * cell - 1, cell + 2, cell + 2);
    }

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
}
