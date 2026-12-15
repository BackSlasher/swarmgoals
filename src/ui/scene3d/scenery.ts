// The far horizon, drawn first in screen space (CSS px, y down, origin top
// left): the dusk sky, a ferris wheel, striped tents and strings of lights.
// Flat low-poly shapes, rebuilt only when the viewport changes. Fireworks for
// a solved level live here too.

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RingGeometry,
} from "three";
import { radialMaterial, setVec, skyMaterial } from "./materials";
import type { ScenePalette } from "./palette";
import { rgb01 } from "./palette";
import { InstancePool } from "./pool";

/** Disc quad for bulbs and sparks: 1x1, centred. */
const discGeom = () => new PlaneGeometry(1, 1);

function tri(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array([ax, -ay, 0, bx, -by, 0, cx, -cy, 0]), 3));
  return g;
}

function rect(x: number, y: number, w: number, h: number, angle = 0): PlaneGeometry {
  const g = new PlaneGeometry(w, h);
  g.rotateZ(-angle);
  g.translate(x, -y, 0);
  return g;
}

export class Scenery {
  readonly group = new Group();
  private readonly sky = skyMaterial();
  private readonly skyMesh: Mesh;
  private readonly shapes = new Group();
  private readonly bulbs: InstancePool;
  private readonly sparks: InstancePool;
  private fw: { x: number; y: number; color: string; delay: number; r: number }[] = [];
  private horizonY = 0;

  constructor() {
    this.skyMesh = new Mesh(new PlaneGeometry(1, 1), this.sky);
    this.skyMesh.renderOrder = 0;
    this.group.add(this.skyMesh, this.shapes);
    const glow = radialMaterial(AdditiveBlending);
    glow.depthTest = false;
    this.bulbs = new InstancePool(this.group, discGeom(), glow, { aColor: 4, aRing: 4 }, 128, 5);
    this.sparks = new InstancePool(this.group, discGeom(), glow, { aColor: 4, aRing: 4 }, 256, 6);
  }

  /** Lay out for a viewport of W x H CSS px with the horizon line at y = horizonY. */
  layout(W: number, H: number, horizonY: number, p: ScenePalette): void {
    this.horizonY = horizonY;
    const u = this.sky.uniforms;
    setVec(u.uTop!, p.skyTop);
    setVec(u.uMid!, p.skyMid);
    setVec(u.uHorizon!, p.skyHorizon);
    u.uHorizonY!.value = horizonY;
    u.uHeight!.value = H;
    this.skyMesh.scale.set(W + 4, horizonY + 6, 1);
    this.skyMesh.position.set(W / 2, -(horizonY + 6) / 2 + 2, 0);

    for (const c of [...this.shapes.children]) {
      this.shapes.remove(c);
      (c as Mesh).geometry.dispose();
    }
    const add = (g: BufferGeometry, color: string, opacity = 1, order = 2) => {
      const m = new Mesh(g, new MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthTest: false, depthWrite: false }));
      m.renderOrder = order;
      this.shapes.add(m);
    };
    this.bulbs.begin();
    const bulb = (x: number, y: number, color: string, size: number) => {
      const i = this.bulbs.add();
      this.bulbs.setTS(i, x, -y, 0, size, size, 1);
      this.bulbs.set("aColor", i, ...rgb01(color), 0.95);
      this.bulbs.set("aRing", i, 1, 0, 0, 1.4);
    };
    const s = Math.max(0.55, Math.min(1.4, horizonY / 120)); // overall scale with the sky band

    // ferris wheel, left, standing on the horizon
    const R = 70 * s;
    const wx = Math.max(R + 10, W * 0.09);
    const wy = horizonY - R - 14 * s;
    add(new RingGeometry(R - 2.2, R + 1.2, 48).translate(wx, -wy, 0), p.wheel, 0.75, 2);
    add(new RingGeometry(R * 0.2 - 1, R * 0.2 + 1, 24).translate(wx, -wy, 0), p.wheel, 0.75, 2);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      add(rect(wx + (Math.cos(a) * R) / 2, wy + (Math.sin(a) * R) / 2, R, 1.4, a), p.wheel, 0.4, 2);
    }
    add(rect(wx - R * 0.32, wy + (horizonY - wy) / 2, 3, horizonY - wy + 4, -0.3), p.tentA, 1, 2);
    add(rect(wx + R * 0.32, wy + (horizonY - wy) / 2, 3, horizonY - wy + 4, 0.3), p.tentA, 1, 2);
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 + 0.13;
      bulb(wx + Math.cos(a) * R, wy + Math.sin(a) * R, p.bulbs[k % p.bulbs.length]!, 13 * s);
    }

    // tents: a left one by the wheel, two on the right
    const tent = (cx: number, w: number, h: number) => {
      const base = horizonY + 2;
      add(tri(cx - w / 2, base, cx + w / 2, base, cx, base - h), p.tentB, 1, 3);
      const stripes = 5;
      for (let k = 0; k < stripes; k += 2) {
        const x0 = cx - w / 2 + (k * w) / stripes;
        const x1 = cx - w / 2 + ((k + 1) * w) / stripes;
        add(tri(x0, base, x1, base, cx, base - h), p.tentA, 1, 3);
      }
      bulb(cx, base - h - 3 * s, p.bulbs[0]!, 16 * s);
    };
    tent(wx + R + 70 * s, 70 * s, 62 * s);
    tent(W - 190 * s, 110 * s, 92 * s);
    tent(W - 80 * s, 96 * s, 76 * s);

    // strings of lights sagging across the top corners
    const string = (x0: number, y0: number, x1: number, y1: number, sag: number, n: number, off: number) => {
      const pts: number[] = [];
      for (let k = 0; k <= 24; k++) {
        const t = k / 24;
        pts.push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + sag * 4 * t * (1 - t));
      }
      for (let k = 0; k < 24; k++) {
        const [ax, ay, bx, by] = [pts[2 * k]!, pts[2 * k + 1]!, pts[2 * k + 2]!, pts[2 * k + 3]!];
        add(rect((ax + bx) / 2, (ay + by) / 2, Math.hypot(bx - ax, by - ay) + 0.5, 1.2, Math.atan2(by - ay, bx - ax)), p.skyMid, 0.9, 2);
      }
      for (let k = 1; k < n; k++) {
        const t = k / n;
        bulb(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + sag * 4 * t * (1 - t) + 4, p.bulbs[(k + off) % p.bulbs.length]!, 12 * s);
      }
    };
    string(-10, 22 * s, W * 0.3, 6 * s, 34 * s, 10, 0);
    string(W * 0.62, 4 * s, W + 10, 26 * s, 40 * s, 11, 2);
    this.bulbs.end();

    // fireworks positions for the solved celebration
    // over the ground beside the field and low in the sky (the toasts cover the top middle)
    this.fw = [
      { x: W * 0.09, y: H * 0.42, color: p.success, delay: 0, r: 80 * s },
      { x: W * 0.92, y: H * 0.36, color: p.bulbs[1]!, delay: 250, r: 90 * s },
      { x: W * 0.9, y: H * 0.78, color: p.solved, delay: 550, r: 75 * s },
      { x: W * 0.1, y: H * 0.8, color: p.bulbs[0]!, delay: 800, r: 75 * s },
      { x: W * 0.5, y: horizonY * 0.62, color: p.solved, delay: 1100, r: 70 * s },
    ];

  }

  /** Fireworks `t` ms into the celebration; false once they are over. */
  fireworks(t: number | null): boolean {
    this.sparks.begin();
    let live = false;
    if (t !== null) {
      for (const f of this.fw) {
        for (let rep = 0; rep < 2; rep++) {
          const a = (t - f.delay - rep * 1500) / 1300;
          if (a <= 0 || a >= 1) continue;
          live = true;
          const e = 1 - (1 - a) * (1 - a);
          const n = 16;
          for (let k = 0; k < n; k++) {
            const ang = (k / n) * Math.PI * 2 + rep;
            for (const seg of [1, 0.7, 0.42]) {
              const i = this.sparks.add();
              const r = f.r * e * seg;
              const sz = (13 - seg * 5) * (1 - a * 0.5);
              this.sparks.setTS(i, f.x + Math.cos(ang) * r, -(f.y + Math.sin(ang) * r + a * a * 18), 0, sz, sz, 1);
              this.sparks.set("aColor", i, ...rgb01(f.color), (1 - a) * seg);
              this.sparks.set("aRing", i, 1, 0, 0, 1.2);
            }
          }
          const i = this.sparks.add();
          this.sparks.setTS(i, f.x, -f.y, 0, 14 * (1 - a), 14 * (1 - a), 1);
          this.sparks.set("aColor", i, 1, 1, 1, 1 - a);
          this.sparks.set("aRing", i, 1, 0, 0, 1);
        }
      }
      if (t < 3200) live = true;
    }
    this.sparks.end();
    return live;
  }

  get horizon(): number {
    return this.horizonY;
  }
}
