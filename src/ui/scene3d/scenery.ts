// The fairground around the field, in world space: a dark ground that runs
// under and past everything, a dusk sky that rises behind a horizon, a ferris
// wheel, striped tents and strings of lights standing on a ring around the
// field, and fireworks in the sky when a level is solved.
//
// It is drawn in its own pass before the field (SceneRenderer.draw), so the
// field, drones and markers always draw over it: scenery never covers the
// board. Things that would stand between the camera and the field fade out,
// things far back sink into the dusk, and the whole lot is dimmer than the
// board. Nothing here is pickable (picking is analytic, see geometry.ts).
//
// The view is orthographic, so there is no real horizon: the sky is the far
// ground (past a line across the view direction), shaded as sky, and it fades
// away as the camera looks straight down.
//
// Sizes and distances are in "default-view px" (u = 1 / the default framing's
// px per cell), so the scenery looks the same at the default view whatever the
// field size. Every knob is in SCENERY below.

import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  TorusGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { CameraBasis, Ray, V3 } from "./geometry";
import { radialMaterial } from "./materials";
import type { ScenePalette } from "./palette";
import { rgb01 } from "./palette";
import { InstancePool } from "./pool";

/**
 * Tuning knobs for the fairground. Distances and sizes are in default-view px.
 * To tone it all down: lower `brightness`, `glow`, `sky` and `density`, or set
 * `enabled: false` for a plain dark ground (also `?scenery=off` in the URL).
 */
export const SCENERY = {
  enabled: true,
  /** Wheel, tents, poles: colour multiplier on their palette colours (1 = as is). */
  brightness: 0.62,
  /** Light bulbs (wheel, tents, strings): glow opacity. */
  glow: 0.5,
  /** Dusk sky above the horizon: 0 = page background, 1 = full palette gradient. */
  sky: 0.55,
  /** Faint lamps scattered on the ground: 0 = none, 1 = bright. */
  groundLights: 0.4,
  /** Ground colour: 0 = page background, 1 = the palette's ground. */
  ground: 0.45,
  /** How much the far scenery sinks into the dusk (0..1). */
  fog: 0.5,
  /** Share of the optional tents and light strings that are placed (0..1); the wheel always is. */
  density: 1,
  /** Gap between the field's edge and the nearest scenery. */
  clearance: 70,
  /** Distance from the field's far edge to the horizon (along the view). */
  horizon: 175,
  /** Screen height the sky gradient takes to go from the horizon glow to the night. */
  skyHeight: 240,
  /** Size of the wheel, tents and poles. */
  scale: 1,
  /** Wheel speed, turns per minute. The scene only redraws when something else moves,
   *  so the wheel turns while drones fly or the camera moves, and rests when idle. */
  wheelRpm: 0.8,
  /** Bulb twinkle depth (0 = steady). */
  twinkle: 0.35,
} as const;

/** ?scenery=off in the URL turns the fairground off (for comparisons). */
const sceneryOn = (): boolean => SCENERY.enabled && new URLSearchParams(globalThis.location?.search ?? "").get("scenery") !== "off";

const GLSL_COMMON = /* glsl */ `
  uniform vec2 uFwd;      // floor direction up the screen (away from the camera)
  uniform vec2 uRight;    // floor direction to the screen's right
  uniform float uSupF;    // the field's half extent along uFwd
  uniform float uSupR;    // ... and along uRight
  uniform float uClear;   // clearance (world units)
  uniform float uHorizon; // forward distance of the horizon from the field's centre
  uniform float uSkyH;    // sky gradient height (view units)
  uniform float uSinE;    // sin(elevation)
  uniform float uSkyAmt;  // 1 = sky shown, fading to 0 looking straight down
  uniform float uOcc;     // 1 = fade what stands between camera and field, 0 looking straight down
  uniform float uUnit;    // world units per default-view px
  uniform float uTime;
  uniform vec3 uBg;
  uniform vec3 uGround;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyMid;
  uniform vec3 uSkyHorizon;
  uniform float uBright;
  uniform float uSky;
  uniform float uFog;
  vec3 groundBase() { return mix(uBg, uGround, ${SCENERY.ground.toFixed(3)}); }
  vec3 fogColor() { return mix(groundBase(), mix(uBg, uSkyHorizon, uSky * 0.55), 0.55 * uSkyAmt); }
`;

/** Shared uniforms (one object, so both materials see every update). */
function uniforms() {
  return {
    uFwd: { value: [0, -1] },
    uRight: { value: [1, 0] },
    uSupF: { value: 1 },
    uSupR: { value: 1 },
    uClear: { value: 1 },
    uHorizon: { value: 10 },
    uSkyH: { value: 5 },
    uSinE: { value: 0.8 },
    uSkyAmt: { value: 1 },
    uOcc: { value: 1 },
    uUnit: { value: 0.025 },
    uTime: { value: 0 },
    uBg: { value: new Vector3() },
    uGround: { value: new Vector3() },
    uSkyTop: { value: new Vector3() },
    uSkyMid: { value: new Vector3() },
    uSkyHorizon: { value: new Vector3() },
    uBulbs: { value: [new Vector3(), new Vector3(), new Vector3(), new Vector3()] },
    uBright: { value: SCENERY.brightness as number },
    uSky: { value: SCENERY.sky as number },
    uFog: { value: SCENERY.fog as number },
    uLights: { value: SCENERY.groundLights as number },
    uHalf: { value: [1, 1] },
    uPath: { value: [40, 70] },
  };
}
type Uniforms = ReturnType<typeof uniforms>;

/** The ground and the sky: one quad on the ground plane, laid under the whole view. */
function fairgroundMaterial(u: Uniforms): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: u,
    vertexShader: /* glsl */ `
      varying vec2 vXZ;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vXZ = w.xz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform vec3 uBulbs[4];
      uniform float uLights;
      uniform vec2 uHalf;
      uniform vec2 uPath;
      varying vec2 vXZ;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        vec2 p = vXZ;
        vec2 q = abs(p) - uHalf;
        float r = (length(max(q, 0.0)) + min(max(q.x, q.y), 0.0)) / uUnit; // px from the field's edge
        float h = (dot(p, uFwd) - uHorizon) * uSinE / uSkyH;               // 0 at the horizon, 1 a sky height above
        vec3 g = groundBase() * mix(1.0, 0.72, smoothstep(250.0, 1100.0, r));
        // the midway: a soft path around the field
        float path = smoothstep(uPath.x - 10.0, uPath.x, r) * (1.0 - smoothstep(uPath.y, uPath.y + 10.0, r));
        g = mix(g, mix(g, uSkyMid, 0.22), path);
        // faint lamps scattered over the ground (none near the field)
        vec2 gp = p / (uUnit * 44.0);
        vec2 cell = floor(gp);
        float hs = hash(cell);
        vec2 c = cell + 0.2 + 0.6 * vec2(hash(cell + 7.1), hash(cell + 3.3));
        float d = length(gp - c) * 44.0;
        float on = step(0.87, hs) * smoothstep(uPath.y, uPath.y + 30.0, r) * mix(1.0, 0.45, smoothstep(300.0, 900.0, r));
        float tw = 0.75 + 0.25 * sin(uTime * 0.0016 + hs * 40.0);
        vec3 lc = uBulbs[int(mod(floor(hs * 97.0), 4.0))];
        g += lc * on * tw * uLights * ((1.0 - smoothstep(1.0, 3.2, d)) * 0.8 + (1.0 - smoothstep(0.0, 15.0, d)) * 0.12);
        // the far ground warms towards the horizon glow
        g = mix(g, fogColor(), smoothstep(-0.5, 0.0, h) * 0.5 * uSkyAmt);
        // dusk sky with a few stars
        vec3 sky = mix(mix(uSkyMid, uSkyHorizon, 0.7), uSkyMid, smoothstep(0.0, 0.32, h));
        sky = mix(sky, uSkyTop, smoothstep(0.25, 1.0, h));
        sky = mix(uBg, sky, uSky);
        vec2 sp = vec2(dot(p, uRight), dot(p, uFwd) * uSinE) / (uUnit * 30.0);
        vec2 sc = floor(sp);
        vec2 so = sc + vec2(hash(sc + 7.1), hash(sc + 3.3));
        float star = step(0.93, hash(sc + 1.7)) * (1.0 - smoothstep(0.02, 0.06, length(sp - so))) * smoothstep(0.35, 0.9, h);
        sky += vec3(star * 0.45 * (0.7 + 0.3 * sin(uTime * 0.001 + hash(sc) * 30.0)));
        float s = smoothstep(-0.035, 0.035, h) * uSkyAmt;
        gl_FragColor = vec4(mix(g, sky, s), 1.0);
      }
    `,
  });
}

/** Wheel, tents, poles, strings: flat-shaded vertex colours; fades out where it would stand in front of the field. */
function propMaterial(u: Uniforms): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: u,
    transparent: true,
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      attribute vec3 color;
      attribute vec3 aAnchor; // the prop's foot (x, z) and footprint radius
      varying vec3 vColor;
      varying vec3 vW;
      varying float vFade;
      varying float vFog;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vColor = color;
        float dA = dot(aAnchor.xy, uFwd);
        float lat = abs(dot(aAnchor.xy, uRight));
        float front = smoothstep(-0.25, 0.3, -dA / (uSupF + uClear));
        float over = 1.0 - smoothstep(uSupR + aAnchor.z * 0.5, uSupR + aAnchor.z + uClear, lat);
        vFade = 1.0 - front * over * uOcc;
        vFog = uFog * smoothstep(uSupF, uHorizon + uClear, dA);
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      varying vec3 vColor;
      varying vec3 vW;
      varying float vFade;
      varying float vFog;
      void main() {
        if (vFade < 0.01) discard;
        vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
        float key = 0.55 + 0.45 * max(dot(n, normalize(vec3(-0.4, 1.0, 0.55))), 0.0);
        vec3 c = vColor * key * uBright;
        c = mix(c, fogColor(), vFog);
        gl_FragColor = vec4(c, vFade);
      }
    `,
  });
}

// ------------------------------------------------------------ building props

/** Collects triangles (non-indexed) with a colour and a prop anchor per vertex. */
class Builder {
  private parts: BufferGeometry[] = [];

  add(g: BufferGeometry, m: Matrix4, color: string | ((tri: number) => string), anchor: [number, number, number]): void {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.applyMatrix4(m);
    const n = ng.getAttribute("position").count;
    const col = new Float32Array(n * 3);
    const anc = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const c = rgb01(typeof color === "string" ? color : color(Math.floor(i / 3)));
      col.set(c, i * 3);
      anc.set(anchor, i * 3);
    }
    const out = new BufferGeometry();
    out.setAttribute("position", ng.getAttribute("position"));
    out.setAttribute("color", new BufferAttribute(col, 3));
    out.setAttribute("aAnchor", new BufferAttribute(anc, 3));
    this.parts.push(out);
    g.dispose();
  }

  merged(): BufferGeometry {
    const g = this.parts.length ? mergeGeometries(this.parts)! : new BufferGeometry();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    return g;
  }
}

const M = () => new Matrix4();
/** A box from a to b (its long axis), t thick. */
function beam(a: V3, b: V3, t: number): { g: BufferGeometry; m: Matrix4 } {
  const va = new Vector3(...a);
  const vb = new Vector3(...b);
  const len = va.distanceTo(vb);
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  const m = new Matrix4().compose(va.clone().add(vb).multiplyScalar(0.5), q, new Vector3(1, 1, 1));
  return { g: new BoxGeometry(t, len, t), m };
}

interface Bulb {
  x: number;
  y: number;
  z: number;
  size: number;
  color: number;
  /** The prop it hangs on (for fading). */
  ax: number;
  az: number;
  ar: number;
  phase: number;
}

/** A footprint circle on the floor (world units), for tests: nothing may stand on the field. */
export interface Footprint {
  x: number;
  z: number;
  r: number;
  kind: string;
}

/** Props on the ring, in priority order (density keeps a prefix of the optional ones). Angles: degrees in the floor plane, 0 = +X, -90 = the far side at the default view. */
type Prop = { kind: "wheel"; at: number } | { kind: "tent"; at: number; size: number } | { kind: "string"; from: number; to: number };
const PROPS: Prop[] = [
  { kind: "wheel", at: -124 },
  { kind: "tent", at: -55, size: 1.15 },
  { kind: "string", from: -100, to: -72 },
  { kind: "tent", at: -30, size: 0.85 },
  { kind: "tent", at: -160, size: 0.8 },
  { kind: "tent", at: 18, size: 1 },
  { kind: "string", from: 30, to: 75 },
  { kind: "tent", at: 160, size: 1.1 },
  { kind: "tent", at: 95, size: 0.9 },
  { kind: "string", from: 115, to: 145 },
  { kind: "tent", at: -178, size: 0.7 },
];

/** View state the fades are computed from (mirrors the shader uniforms). */
interface ViewState {
  fwd: [number, number];
  right: [number, number];
  supF: number;
  supR: number;
  occ: number;
}

export class Scenery {
  readonly group = new Group();
  private readonly u = uniforms();
  private readonly ground: Mesh;
  private readonly propsMat = propMaterial(this.u);
  private props: Mesh;
  private readonly wheel = new Group();
  private wheelSpin: Mesh;
  private readonly bulbs: InstancePool;
  private readonly sparks: InstancePool;
  private palette: ScenePalette | null = null;
  private key = "";
  private unit = 0.025;
  private half: [number, number] = [1, 1];
  private bulbList: Bulb[] = [];
  private wheelBulbs: Bulb[] = [];
  private wheelR = 1;
  private wheelHub: V3 = [0, 0, 0];
  private wheelYaw = 0;
  private wheelAngle = 0;
  private time = 0;
  private view: ViewState = { fwd: [0, -1], right: [1, 0], supF: 1, supR: 1, occ: 1 };
  private bounds = { min: [0, 0, 0] as V3, max: [0, 0, 0] as V3 };
  private groundCorners: V3[] = [];
  private fw: { at: V3; right: V3; up: V3; color: string; delay: number; r: number; spark: number }[] | null = null;
  private basis: CameraBasis | null = null;
  private readonly on = sceneryOn();
  /** Where props stand (world units), for tests. */
  footprints: Footprint[] = [];
  /** Props' feet and tops (world), for tests: which are on screen. */
  propBoxes: { kind: string; min: V3; max: V3 }[] = [];

  constructor(private readonly groundY: number) {
    this.ground = new Mesh(new BufferGeometry(), fairgroundMaterial(this.u));
    this.ground.geometry.setAttribute("position", new BufferAttribute(new Float32Array(12), 3));
    this.ground.geometry.setIndex([0, 2, 1, 0, 3, 2]);
    this.ground.frustumCulled = false;
    this.ground.renderOrder = 0;
    (this.ground.material as ShaderMaterial).side = DoubleSide; // the corner order depends on the view
    this.props = new Mesh(new BufferGeometry(), this.propsMat);
    this.props.frustumCulled = false;
    this.props.renderOrder = 1;
    this.wheelSpin = new Mesh(new BufferGeometry(), this.propsMat);
    this.wheelSpin.frustumCulled = false;
    this.wheelSpin.renderOrder = 1;
    this.wheel.add(this.wheelSpin);
    this.group.add(this.ground, this.props, this.wheel);
    const glow = radialMaterial(AdditiveBlending);
    glow.depthWrite = false;
    this.bulbs = new InstancePool(this.group, new PlaneGeometry(1, 1), glow, { aColor: 4, aRing: 4 }, 128, 3);
    this.sparks = new InstancePool(this.group, new PlaneGeometry(1, 1), radialMaterial(AdditiveBlending), { aColor: 4, aRing: 4 }, 256, 4);
    this.props.visible = this.on;
    this.wheel.visible = this.on;
    this.bulbs.mesh.visible = this.on;
    if (!this.on) {
      this.u.uSky.value = 0;
      this.u.uLights.value = 0;
    }
  }

  setPalette(p: ScenePalette): void {
    this.palette = p;
    const u = this.u;
    u.uBg.value.set(...rgb01(p.background));
    u.uGround.value.set(...rgb01(p.ground));
    u.uSkyTop.value.set(...rgb01(p.skyTop));
    u.uSkyMid.value.set(...rgb01(p.skyMid));
    u.uSkyHorizon.value.set(...rgb01(p.skyHorizon));
    for (let i = 0; i < 4; i++) u.uBulbs.value[i]!.set(...rgb01(p.bulbs[i % p.bulbs.length]!));
    this.key = ""; // vertex colours
  }

  /**
   * Place the props around a fw x fh field (half extents including the rim: hw, hh)
   * for the default framing's px per cell `k`. Rebuilds only when those change.
   */
  build(hw: number, hh: number, k: number): void {
    const key = `${hw}x${hh}@${k.toFixed(4)}`;
    if (key === this.key || !this.palette) return;
    this.key = key;
    const p = this.palette;
    const u = (this.unit = 1 / k);
    this.half = [hw, hh];
    const S = SCENERY.scale * u;
    const clear = SCENERY.clearance * u;
    this.u.uUnit.value = u;
    this.u.uHalf.value = [hw, hh];
    this.u.uClear.value = clear;
    this.u.uPath.value = [SCENERY.clearance * 0.35, SCENERY.clearance * 0.35 + 26];
    const gy = this.groundY;
    const B = new Builder();
    const spin = new Builder();
    const bulbs: Bulb[] = [];
    const feet: Footprint[] = [];
    const boxes: { kind: string; min: V3; max: V3 }[] = [];
    const bulbAt = (x: number, y: number, z: number, size: number, color: number, a: [number, number, number]) =>
      bulbs.push({ x, y, z, size: size * u, color, ax: a[0], az: a[1], ar: a[2], phase: (x * 13.7 + z * 7.3) % 6.283 });

    /** The point at distance c outside the field's rectangle in direction `deg` from its centre, and the outward normal there. */
    const ring = (deg: number, c: number): { x: number; z: number; nx: number; nz: number } => {
      const a = (deg * Math.PI) / 180;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const t = Math.min(hw / Math.max(1e-6, Math.abs(dx)), hh / Math.max(1e-6, Math.abs(dz)));
      const px = dx * (t + c);
      const pz = dz * (t + c);
      const qx = Math.max(-hw, Math.min(hw, px));
      const qz = Math.max(-hh, Math.min(hh, pz));
      const l = Math.hypot(px - qx, pz - qz) || 1;
      const nx = (px - qx) / l;
      const nz = (pz - qz) / l;
      return { x: qx + nx * c, z: qz + nz * c, nx, nz };
    };

    const optional = PROPS.filter((q) => q.kind !== "wheel");
    const keep = new Set(optional.slice(0, Math.round(optional.length * Math.max(0, Math.min(1, SCENERY.density)))));
    for (const prop of PROPS) {
      if (prop.kind !== "wheel" && !keep.has(prop)) continue;
      if (prop.kind === "wheel") {
        const R = 88 * S;
        const hubH = R + 16 * S;
        const depth = 0.2 * R;
        const o = ring(prop.at, clear + depth + 6 * u);
        const yaw = Math.atan2(o.nx, o.nz); // local +Z faces away from the field: the wheel's face looks at it
        const hub: V3 = [o.x, gy + hubH, o.z];
        const anchor: [number, number, number] = [o.x, o.z, R];
        this.wheelHub = hub;
        this.wheelYaw = yaw;
        this.wheelR = R;
        const place = new Matrix4().compose(new Vector3(...hub), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw), new Vector3(1, 1, 1));
        // turning part, built about the hub in the wheel's plane (local XY)
        spin.add(new TorusGeometry(R, 2.4 * S, 3, 36), M(), p.wheel, anchor);
        spin.add(new TorusGeometry(R * 0.62, 1.4 * S, 3, 28), M(), p.wheel, anchor);
        spin.add(new TorusGeometry(R * 0.16, 2.2 * S, 3, 12), M(), p.wheel, anchor);
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          const sp = beam([0, 0, 0], [Math.cos(a) * R, Math.sin(a) * R, 0], 1.6 * S);
          spin.add(sp.g, sp.m, p.wheel, anchor);
          // gondola: a small box hanging off the rim (turns with it; it's a toy)
          spin.add(new BoxGeometry(9 * S, 8 * S, 8 * S), M().makeTranslation(Math.cos(a) * R, Math.sin(a) * R - 6 * S, 0), k % 2 ? p.tentA : p.tentB, anchor);
        }
        // the stand: an A-frame on each side, and the axle
        for (const side of [-1, 1]) {
          for (const lean of [-1, 1]) {
            const b = beam([0, 0, side * depth * 0.5], [lean * R * 0.5, -hubH, side * depth], 3.2 * S);
            B.add(b.g, place.clone().multiply(b.m), p.tentA, anchor);
          }
        }
        const ax = beam([0, 0, -depth * 0.55], [0, 0, depth * 0.55], 4 * S);
        B.add(ax.g, place.clone().multiply(ax.m), p.tentB, anchor);
        // a ticket booth at its foot
        B.add(new BoxGeometry(22 * S, 16 * S, 14 * S), place.clone().multiply(M().makeTranslation(R * 0.75, -hubH + 8 * S, depth * 0.6)), p.tentB, anchor);
        // footprint: along the wheel's plane
        const tx = Math.cos(yaw);
        const tz = -Math.sin(yaw);
        for (const s of [-1, -0.5, 0, 0.5, 1]) feet.push({ x: o.x + tx * s * R * 0.85, z: o.z + tz * s * R * 0.85, r: depth, kind: "wheel" });
        boxes.push({ kind: "wheel", min: [o.x - R, gy, o.z - R], max: [o.x + R, gy + hubH + R, o.z + R] });
      } else if (prop.kind === "tent") {
        const r = 34 * S * prop.size;
        const h = 58 * S * prop.size;
        const wall = 16 * S * prop.size;
        const o = ring(prop.at, clear + r);
        const anchor: [number, number, number] = [o.x, o.z, r];
        const seg = 10;
        const stripe = (i: number) => (Math.floor(i / 2) % 2 ? p.tentA : p.tentB);
        const at = M().makeTranslation(o.x, gy + wall + h / 2, o.z);
        B.add(new ConeGeometry(r * 1.08, h, seg, 1, true), at, stripe, anchor);
        B.add(new CylinderGeometry(r, r, wall, seg, 1, true), M().makeTranslation(o.x, gy + wall / 2, o.z), (i) => (Math.floor(i / 2) % 2 ? p.tentB : p.tentA), anchor);
        // a pennant pole on top
        const pole = beam([o.x, gy + wall + h - 2 * S, o.z], [o.x, gy + wall + h + 14 * S, o.z], 1.6 * S);
        B.add(pole.g, pole.m, p.tentB, anchor);
        B.add(new ConeGeometry(4 * S, 9 * S, 3, 1), M().makeRotationZ(-Math.PI / 2).premultiply(M().makeTranslation(o.x + 4.5 * S, gy + wall + h + 10 * S, o.z)), p.wheel, anchor);
        bulbAt(o.x, gy + wall + h + 15 * S, o.z, 15 * prop.size, 0, anchor);
        // bulbs round the eave
        for (let k = 0; k < seg; k += 2) {
          const a = (k / seg) * Math.PI * 2;
          bulbAt(o.x + Math.cos(a) * r * 1.08, gy + wall, o.z + Math.sin(a) * r * 1.08, 8, 1 + (k / 2) % 3, anchor);
        }
        feet.push({ x: o.x, z: o.z, r: r * 1.08, kind: "tent" });
        boxes.push({ kind: "tent", min: [o.x - r, gy, o.z - r], max: [o.x + r, gy + wall + h + 15 * S, o.z + r] });
      } else {
        // poles along the ring with sagging strings of bulbs between them
        const n = Math.max(2, Math.round(Math.abs(prop.to - prop.from) / 14) + 1);
        const H = 66 * S;
        const tops: V3[] = [];
        for (let k = 0; k < n; k++) {
          const o = ring(prop.from + ((prop.to - prop.from) * k) / (n - 1), clear + 12 * u);
          const anchor: [number, number, number] = [o.x, o.z, 10 * u];
          const b = beam([o.x, gy, o.z], [o.x, gy + H, o.z], 2.4 * S);
          B.add(b.g, b.m, p.tentB, anchor);
          tops.push([o.x, gy + H, o.z]);
          feet.push({ x: o.x, z: o.z, r: 3 * u, kind: "pole" });
        }
        for (let k = 0; k + 1 < tops.length; k++) {
          const [a, b] = [tops[k]!, tops[k + 1]!];
          const mid: [number, number, number] = [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2, Math.hypot(b[0] - a[0], b[2] - a[2]) / 2];
          const sag = 0.16 * Math.hypot(b[0] - a[0], b[2] - a[2]);
          const pt = (t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
          const segs = 8;
          for (let j = 0; j < segs; j++) {
            const w = beam(pt(j / segs), pt((j + 1) / segs), 1 * S);
            B.add(w.g, w.m, p.skyMid, mid);
            feet.push({ x: pt(j / segs)[0], z: pt(j / segs)[2], r: 1 * u, kind: "string" });
          }
          for (let j = 1; j < 6; j++) {
            const q = pt(j / 6);
            bulbAt(q[0], q[1] - 3 * S, q[2], 10, (j + k) % 4, mid);
          }
        }
        let mn: V3 = [Infinity, gy, Infinity];
        let mx: V3 = [-Infinity, gy + H, -Infinity];
        for (const t of tops) {
          mn = [Math.min(mn[0], t[0]), gy, Math.min(mn[2], t[2])];
          mx = [Math.max(mx[0], t[0]), gy + H, Math.max(mx[2], t[2])];
        }
        boxes.push({ kind: "string", min: mn, max: mx });
      }
    }

    this.props.geometry.dispose();
    this.props.geometry = B.merged();
    this.wheelSpin.geometry.dispose();
    this.wheelSpin.geometry = spin.merged();
    this.wheel.position.set(...this.wheelHub);
    this.wheel.rotation.set(0, this.wheelYaw, 0);
    this.wheelSpin.rotation.z = this.wheelAngle;
    this.bulbList = bulbs;
    this.wheelBulbs = Array.from({ length: 12 }, (_, k) => ({ x: 0, y: 0, z: 0, size: 11 * u, color: k % 4, ax: this.wheelHub[0], az: this.wheelHub[2], ar: this.wheelR, phase: k * 1.7 }));
    this.footprints = feet;
    this.propBoxes = boxes;
    let mn: V3 = [Infinity, Infinity, Infinity];
    let mx: V3 = [-Infinity, -Infinity, -Infinity];
    for (const b of boxes) {
      mn = [Math.min(mn[0], b.min[0]), Math.min(mn[1], b.min[1]), Math.min(mn[2], b.min[2])];
      mx = [Math.max(mx[0], b.max[0]), Math.max(mx[1], b.max[1]), Math.max(mx[2], b.max[2])];
    }
    this.bounds = boxes.length ? { min: mn, max: mx } : { min: [0, gy, 0], max: [0, gy, 0] };
    this.layBulbs();
  }

  /**
   * Follow the camera: the view-dependent uniforms (horizon, fades), the ground
   * quad under `corners` (the view's corners on the ground plane), billboards.
   */
  layout(b: CameraBasis, corners: V3[]): void {
    const [hw, hh] = this.half;
    const u = this.unit;
    this.basis = b;
    const fl = Math.hypot(b.up[0], b.up[2]) || 1;
    const fwd: [number, number] = [b.up[0] / fl, b.up[2] / fl];
    const rl = Math.hypot(b.right[0], b.right[2]) || 1;
    const right: [number, number] = [b.right[0] / rl, b.right[2] / rl];
    const elev = (Math.asin(Math.max(-1, Math.min(1, b.back[1]))) * 180) / Math.PI;
    const supF = Math.abs(fwd[0]) * hw + Math.abs(fwd[1]) * hh;
    const supR = Math.abs(right[0]) * hw + Math.abs(right[1]) * hh;
    const occ = 1 - smooth(72, 88, elev);
    this.view = { fwd, right, supF, supR, occ };
    const U = this.u;
    U.uFwd.value = fwd;
    U.uRight.value = right;
    U.uSupF.value = supF;
    U.uSupR.value = supR;
    U.uHorizon.value = supF + SCENERY.horizon * u;
    U.uSkyH.value = SCENERY.skyHeight * u;
    U.uSinE.value = Math.max(0.05, b.back[1]);
    U.uSkyAmt.value = this.on ? 1 - smooth(58, 82, elev) : 0;
    U.uOcc.value = occ;

    // ground: the view's footprint on the ground plane, grown so no edge shows
    const cx = corners.reduce((s, c) => s + c[0], 0) / corners.length;
    const cz = corners.reduce((s, c) => s + c[2], 0) / corners.length;
    const g = this.ground.geometry.getAttribute("position") as BufferAttribute;
    this.groundCorners = corners.map((c) => [cx + (c[0] - cx) * 1.3, this.groundY, cz + (c[2] - cz) * 1.3]);
    this.groundCorners.forEach((c, i) => g.setXYZ(i, c[0], c[1], c[2]));
    g.needsUpdate = true;
    this.ground.geometry.computeBoundingSphere();

    // billboards face the camera
    const turn = (geo: BufferGeometry) => {
      const pos = geo.getAttribute("position") as BufferAttribute;
      for (let i = 0; i < 4; i++) {
        const x = (i % 2) - 0.5;
        const y = 0.5 - Math.floor(i / 2);
        pos.setXYZ(i, b.right[0] * x + b.up[0] * y, b.right[1] * x + b.up[1] * y, b.right[2] * x + b.up[2] * y);
      }
      pos.needsUpdate = true;
    };
    this.bulbs.editGeometry(turn);
    this.sparks.editGeometry(turn);
    this.layBulbs();
  }

  /** Advance the scenery's clock (wheel, twinkle) by a rendered frame's dt. */
  tick(dtMs: number): void {
    if (!this.on) return;
    this.time += dtMs;
    this.u.uTime.value = this.time;
    this.wheelAngle = (this.wheelAngle + (dtMs / 60000) * SCENERY.wheelRpm * Math.PI * 2) % (Math.PI * 2);
    this.wheelSpin.rotation.z = this.wheelAngle;
    this.layBulbs();
  }

  /** Fade of a prop at (ax, az) with footprint radius ar: 0 where it would stand in front of the field (same as the shader). */
  private fade(ax: number, az: number, ar: number): number {
    const v = this.view;
    const clear = this.u.uClear.value;
    const dA = ax * v.fwd[0] + az * v.fwd[1];
    const lat = Math.abs(ax * v.right[0] + az * v.right[1]);
    const front = smooth(-0.25, 0.3, -dA / (v.supF + clear));
    const over = 1 - smooth(v.supR + ar * 0.5, v.supR + ar + clear, lat);
    return 1 - front * over * v.occ;
  }

  private fog(ax: number, az: number): number {
    const dA = ax * this.view.fwd[0] + az * this.view.fwd[1];
    return SCENERY.fog * smooth(this.view.supF, this.u.uHorizon.value + this.u.uClear.value, dA);
  }

  private layBulbs(): void {
    const P = this.bulbs;
    const pal = this.palette;
    P.begin();
    if (this.on && pal) {
      // the wheel's rim bulbs turn with it
      const R = this.wheelR;
      const cy = Math.cos(this.wheelYaw);
      const sy = Math.sin(this.wheelYaw);
      this.wheelBulbs.forEach((w, k) => {
        const a = (k / 12) * Math.PI * 2 + this.wheelAngle;
        const lx = Math.cos(a) * R;
        w.x = this.wheelHub[0] + lx * cy;
        w.y = this.wheelHub[1] + Math.sin(a) * R;
        w.z = this.wheelHub[2] - lx * sy;
      });
      for (const q of [...this.bulbList, ...this.wheelBulbs]) {
        const f = this.fade(q.ax, q.az, q.ar);
        if (f < 0.01) continue;
        const tw = 1 - SCENERY.twinkle * 0.5 * (1 + Math.sin(this.time * 0.0021 + q.phase * 5));
        const a = SCENERY.glow * f * tw * (1 - this.fog(q.ax, q.az) * 0.7);
        const i = P.add();
        P.setTS(i, q.x, q.y, q.z, q.size, q.size, q.size);
        P.set("aColor", i, ...rgb01(pal.bulbs[q.color % pal.bulbs.length]!), a);
        P.set("aRing", i, 1, 0, 0, 1.4);
      }
    }
    P.end();
  }

  /** Near and far clip distances (along `forward` from `pos`) that hold the ground quad, the props and fireworks. */
  depthRange(pos: V3, forward: V3): { near: number; far: number } {
    let lo = Infinity;
    let hi = -Infinity;
    const d = (x: number, y: number, z: number) => {
      const v = (x - pos[0]) * forward[0] + (y - pos[1]) * forward[1] + (z - pos[2]) * forward[2];
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    };
    for (const c of this.groundCorners) d(c[0], c[1], c[2]);
    const { min, max } = this.bounds;
    for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) d(x, y, z);
    for (const f of this.fw ?? []) d(f.at[0], f.at[1], f.at[2]);
    const pad = 4 + 50 * this.unit;
    return { near: Math.max(0.01, lo - pad), far: hi + pad };
  }

  /**
   * Fireworks `t` ms into the celebration; false once they are over. They are
   * placed in the sky behind the field when the celebration starts, from the
   * camera as it is then: `rayAt` gives the view ray through a CSS px of a
   * W x H view at `k` px per world unit.
   */
  fireworks(t: number | null, rayAt: (px: number, py: number) => Ray, W: number, H: number, k: number): boolean {
    const S = this.sparks;
    S.begin();
    let live = false;
    if (t === null) this.fw = null;
    else {
      if (!this.fw && this.palette) this.fw = this.placeFireworks(rayAt, W, H, k);
      for (const f of this.fw ?? []) {
        for (let rep = 0; rep < 2; rep++) {
          const a = (t - f.delay - rep * 1500) / 1300;
          if (a <= 0 || a >= 1) continue;
          live = true;
          const e = 1 - (1 - a) * (1 - a);
          const n = 16;
          // burst in the screen plane as of the launch (fall: down the screen)
          const [R, U] = [f.right, f.up];
          for (let kk = 0; kk < n; kk++) {
            const ang = (kk / n) * Math.PI * 2 + rep;
            for (const seg of [1, 0.7, 0.42]) {
              const i = S.add();
              const r = f.r * e * seg;
              const sz = (13 - seg * 5) * (1 - a * 0.5) * f.spark;
              const dx = Math.cos(ang) * r;
              const dy = Math.sin(ang) * r - a * a * 18 * f.spark;
              S.setTS(i, f.at[0] + R[0] * dx + U[0] * dy, f.at[1] + R[1] * dx + U[1] * dy, f.at[2] + R[2] * dx + U[2] * dy, sz, sz, sz);
              S.set("aColor", i, ...rgb01(f.color), (1 - a) * seg);
              S.set("aRing", i, 1, 0, 0, 1.2);
            }
          }
          const i = S.add();
          const c = 14 * (1 - a) * f.spark;
          S.setTS(i, f.at[0], f.at[1], f.at[2], c, c, c);
          S.set("aColor", i, 1, 1, 1, 1 - a);
          S.set("aRing", i, 1, 0, 0, 1);
        }
      }
      if (t < 3200) live = true;
    }
    S.end();
    return live;
  }

  private placeFireworks(rayAt: (px: number, py: number) => Ray, W: number, H: number, k: number) {
    const p = this.palette!;
    const s = Math.max(0.55, Math.min(1.4, H / 800));
    const px = 1 / k; // world units per CSS px now
    const target = this.u.uHorizon.value; // burst over the horizon line...
    const minY = this.groundY + 60 * this.unit; // ... or at least well above the ground
    const at = (x: number, y: number): V3 => {
      const r = rayAt(x, y);
      const f = this.view.fwd;
      const hd = r.dir[0] * f[0] + r.dir[2] * f[1];
      const o = r.origin[0] * f[0] + r.origin[2] * f[1];
      let t = Math.abs(hd) > 1e-3 ? (target - o) / hd : (minY - r.origin[1]) / r.dir[1];
      if (r.origin[1] + r.dir[1] * t < minY) t = (minY - r.origin[1]) / r.dir[1];
      return [r.origin[0] + r.dir[0] * t, r.origin[1] + r.dir[1] * t, r.origin[2] + r.dir[2] * t];
    };
    // the same spots on screen as the old painted sky: beside the field and low in the sky (toasts cover the top middle)
    const list = [
      { x: W * 0.09, y: H * 0.3, color: p.success, delay: 0, r: 80 * s },
      { x: W * 0.92, y: H * 0.26, color: p.bulbs[1]!, delay: 250, r: 90 * s },
      { x: W * 0.9, y: H * 0.72, color: p.solved, delay: 550, r: 75 * s },
      { x: W * 0.1, y: H * 0.76, color: p.bulbs[0]!, delay: 800, r: 75 * s },
      { x: W * 0.5, y: H * 0.1, color: p.solved, delay: 1100, r: 70 * s },
    ];
    const b = this.basis;
    const right: V3 = b ? [...b.right] : [1, 0, 0];
    const up: V3 = b ? [...b.up] : [0, 1, 0];
    return list.map((f) => ({ at: at(f.x, f.y), right, up, color: f.color, delay: f.delay, r: f.r * px, spark: px }));
  }
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
