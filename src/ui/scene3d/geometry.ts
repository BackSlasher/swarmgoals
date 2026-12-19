// Pure maths of the 3D view (no Three.js, unit-tested): cell <-> world mapping,
// the default orthographic camera, fitting the field into the viewport, reading
// back the frustum of the (orbited, panned, zoomed) camera, and hit-testing by
// casting the click ray onto drones and the field plane.
//
// World axes are Three.js's: Y is up. The field lies on the Y = 0 plane,
// centred on the origin. Grid x maps to world +X (right) and grid y (forward,
// away from the viewer) maps to world -Z. Grid y is never vertical.

export type V3 = [number, number, number];

/** Drone body: a cube of side DRONE_SIZE whose bottom hovers at DRONE_HOVER above the field. */
export const DRONE_SIZE = 0.72;
export const DRONE_HOVER = 0.18;
/** Ground robots (Act 2): wheel radius (the body's clearance) and the body's height as a share of DRONE_SIZE. */
export const GROUND_HOVER = 0.1;
/** Ground robots' wheel radius: a little more than the clearance, so the wheels show at the sides. */
export const WHEEL_RADIUS = 0.12;
export const GROUND_BODY = 0.62;
/** A shelf's rack: the underside of its tray (clear of a ground drone's body, GROUND_HOVER +
 *  DRONE_SIZE * GROUND_BODY), and how far a drone lifts it off the floor. */
export const RACK_TRAY = 0.66;
export const RACK_LIFT = 0.09;
/** Top of the drone including the rotor discs. */
export const DRONE_TOP = DRONE_HOVER + DRONE_SIZE + 0.04;

/** Default camera (the player can orbit away from it): yaw turns the view so grid x runs slightly up to the right (we see the left and front faces);
 *  elevation is the angle of the view ray above the field. */
export const CAMERA_YAW_DEG = 20;
export const CAMERA_ELEVATION_DEG = 55;

/** World position (X, Z) of the centre of grid cell (x, y) on a width x height field. Fractional cells interpolate. */
export function cellToWorld(x: number, y: number, width: number, height: number): { X: number; Z: number } {
  return { X: x + 0.5 - width / 2, Z: -(y + 0.5 - height / 2) };
}

/** Grid cell containing world point (X, Z), or null off the field. */
export function worldToCell(X: number, Z: number, width: number, height: number): { x: number; y: number } | null {
  const x = Math.floor(X + width / 2);
  const y = Math.floor(-Z + height / 2);
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  return { x, y };
}

export interface CameraBasis {
  /** Unit vector from the target towards the camera. */
  back: V3;
  /** View direction (= -back). */
  forward: V3;
  /** Screen right and screen up, in world space. */
  right: V3;
  up: V3;
}

/** The camera axes for a yaw and elevation (degrees). Same as Three's lookAt with world up (0,1,0). */
export function cameraBasis(yawDeg = CAMERA_YAW_DEG, elevDeg = CAMERA_ELEVATION_DEG): CameraBasis {
  const yaw = (yawDeg * Math.PI) / 180;
  const el = (elevDeg * Math.PI) / 180;
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  const se = Math.sin(el);
  const ce = Math.cos(el);
  const back: V3 = [-s * ce, se, c * ce];
  return { back, forward: [-back[0], -back[1], -back[2]], right: [c, 0, s], up: [s * se, ce, -c * se] };
}

/** Lowest view elevation the player can orbit down to (degrees): the field stays a floor seen from above. */
export const MIN_ELEVATION_DEG = 20;

/** The axes of a camera from its world matrix (column-major, as Three's Matrix4.elements). */
export function basisFromMatrix(e: ArrayLike<number>): CameraBasis {
  const back: V3 = [e[8]!, e[9]!, e[10]!];
  return { back, forward: [-back[0], -back[1], -back[2]], right: [e[0]!, e[1]!, e[2]!], up: [e[4]!, e[5]!, e[6]!] };
}

/** What frustumFromCamera needs of an orthographic camera. */
export interface OrthoCam {
  position: V3;
  left: number;
  right: number;
  top: number;
  bottom: number;
  zoom: number;
}

/**
 * The frustum (in view units relative to `target`, as screenRay and project use)
 * that an orthographic camera with basis `b` actually shows on a canvas `widthPx`
 * CSS px wide. Three zooms about the middle of left..right, top..bottom.
 */
export function frustumFromCamera(c: OrthoCam, b: CameraBasis, target: V3, widthPx: number): Frustum {
  const { vx: ox, vy: oy } = toView(c.position, target, b);
  const cx = (c.left + c.right) / 2;
  const cy = (c.top + c.bottom) / 2;
  const dx = (c.right - c.left) / (2 * c.zoom);
  const dy = (c.top - c.bottom) / (2 * c.zoom);
  return { left: ox + cx - dx, right: ox + cx + dx, top: oy + cy + dy, bottom: oy + cy - dy, k: Math.max(1, widthPx) / (2 * dx) };
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** View-space (screen-plane) coordinates of a world point relative to the camera target. */
export function toView(p: V3, target: V3, b: CameraBasis): { vx: number; vy: number } {
  const d: V3 = [p[0] - target[0], p[1] - target[1], p[2] - target[2]];
  return { vx: dot(d, b.right), vy: dot(d, b.up) };
}

/** Orthographic frustum in view units, plus k = CSS px per world unit. */
export interface Frustum {
  left: number;
  right: number;
  top: number;
  bottom: number;
  k: number;
}

export interface Viewport {
  width: number;
  height: number;
  insets: { top: number; bottom: number };
  /** Free margin (CSS px) around the fitted points. */
  margin: number;
}

/**
 * Fit the given world points into the viewport: as large as possible, centred
 * horizontally and in the band between the insets.
 */
export function fitFrustum(points: V3[], target: V3, b: CameraBasis, vp: Viewport): Frustum {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    const { vx, vy } = toView(p, target, b);
    minX = Math.min(minX, vx);
    maxX = Math.max(maxX, vx);
    minY = Math.min(minY, vy);
    maxY = Math.max(maxY, vy);
  }
  const W = Math.max(1, vp.width);
  const H = Math.max(1, vp.height);
  const availW = Math.max(20, W - 2 * vp.margin);
  const availH = Math.max(20, H - vp.insets.top - vp.insets.bottom - 2 * vp.margin);
  const k = Math.min(availW / Math.max(1e-6, maxX - minX), availH / Math.max(1e-6, maxY - minY));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cyPx = vp.insets.top + vp.margin + availH / 2; // where the centre goes, px from the top
  const top = cy + cyPx / k;
  return { left: cx - W / (2 * k), right: cx + W / (2 * k), top, bottom: top - H / k, k };
}

/** View-relative CSS px of a world point (inverse of screenRay's origin). */
export function project(p: V3, target: V3, b: CameraBasis, f: Frustum): { px: number; py: number } {
  const { vx, vy } = toView(p, target, b);
  return { px: (vx - f.left) * f.k, py: (f.top - vy) * f.k };
}

export interface Ray {
  origin: V3;
  dir: V3;
}

/** The view ray through a CSS pixel (orthographic: every ray is parallel to the view direction). */
export function screenRay(px: number, py: number, target: V3, b: CameraBasis, f: Frustum, back = 1000): Ray {
  const vx = f.left + px / f.k;
  const vy = f.top - py / f.k;
  const o: V3 = [0, 1, 2].map((i) => target[i]! + b.right[i]! * vx + b.up[i]! * vy + b.back[i]! * back) as V3;
  return { origin: o, dir: b.forward };
}

/** Where a ray meets the horizontal plane Y = h, or null if it is parallel or behind. */
export function rayPlaneY(r: Ray, h: number): V3 | null {
  if (Math.abs(r.dir[1]) < 1e-9) return null;
  const t = (h - r.origin[1]) / r.dir[1];
  if (t < 0) return null;
  return [r.origin[0] + r.dir[0] * t, h, r.origin[2] + r.dir[2] * t];
}

/** Ray parameter where the ray enters an axis-aligned box, or null if it misses. */
export function rayBox(r: Ray, min: V3, max: V3): number | null {
  let t0 = -Infinity;
  let t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    const o = r.origin[i]!;
    const d = r.dir[i]!;
    if (Math.abs(d) < 1e-12) {
      if (o < min[i]! || o > max[i]!) return null;
      continue;
    }
    let a = (min[i]! - o) / d;
    let c = (max[i]! - o) / d;
    if (a > c) [a, c] = [c, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, c);
    if (t0 > t1) return null;
  }
  return t1 < 0 ? null : Math.max(0, t0);
}

export interface PickDrone {
  id: number;
  /** Drawn (interpolated) world centre on the field plane. */
  X: number;
  Z: number;
  /** Bottom of the body above the field (fried drones rest on the field). */
  hover: number;
}

/** The nearest drone body the ray hits (with `pad` world units of slack around the body), or null. */
export function pickDrone(r: Ray, drones: readonly PickDrone[], pad = 0.04): number | null {
  let best: number | null = null;
  let bestT = Infinity;
  const h = DRONE_SIZE / 2 + pad;
  for (const d of drones) {
    const t = rayBox(r, [d.X - h, d.hover - pad, d.Z - h], [d.X + h, d.hover + DRONE_SIZE + pad, d.Z + h]);
    if (t !== null && t < bestT) {
      bestT = t;
      best = d.id;
    }
  }
  return best;
}
