// The 3D view (Three.js, WebGL2): a neon dance floor seen from a fixed
// orthographic camera, drones as glowing toy cubes. Implements the same
// Renderer interface as the 2D schematic. Reads snapshots only.
//
// Draw calls are per layer, not per drone: bodies, rotors, halos, glow pools,
// shadows, tiles and markers are instanced. draw() renders only when something
// changed or animates (glides, crash pulse, solved fireworks).

import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ColorManagement,
  Group,
  LinearSRGBColorSpace,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  NormalBlending,
  OrthographicCamera,
  PlaneGeometry,
  RingGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Cell, DroneSnapshot, WorldSnapshot } from "../../engine/types";
import { ATLAS_COLS, ATLAS_ROWS, animalIndex, animalsOverride, showAnimals } from "../animals";
import type { Highlight, Renderer } from "../rendererApi";
import {
  cameraBasis,
  cellToWorld,
  DRONE_HOVER,
  DRONE_SIZE,
  DRONE_TOP,
  fitFrustum,
  type Frustum,
  type PickDrone,
  pickDrone,
  rayPlaneY,
  screenRay,
  type V3,
  worldToCell,
} from "./geometry";
import {
  bodyMaterial,
  decalMaterial,
  fieldMaterial,
  flatInstancedMaterial,
  groundMaterial,
  iconMaterial,
  radialMaterial,
  rimGlowMaterial,
  setVec,
  slabMaterial,
  tileMaterial,
} from "./materials";
import { NEON_NIGHT, rgb01, type ScenePalette } from "./palette";
import { InstancePool } from "./pool";
import { Scenery } from "./scenery";
import { animalTexture, digitAtlas, displayFontReady, solvedTexture } from "./textures";
import { heldTargets, neighboursOf, SnapshotTimeline } from "./timeline";

ColorManagement.enabled = false; // colours are display values throughout the scene

const SLAB = 0.45; // field slab thickness
const RIM = 0.14; // rim bar width
const GROUND_Y = -SLAB - 0.25;

/** Sky band above the field, CSS px. */
export function skyReserve(viewH: number): number {
  return Math.round(Math.min(150, Math.max(56, viewH * 0.15)));
}

export interface FrameStats {
  frames: number;
  /** Rendered frames (the rest were skipped as unchanged). */
  rendered: number;
  /** CPU ms of the last rendered frame (update + render submit). */
  lastMs: number;
  /** Exponential moving average of lastMs. */
  avgMs: number;
}

export class SceneRenderer implements Renderer {
  private readonly gl: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly bgScene = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly bgCamera = new OrthographicCamera(0, 1, 0, -1, -10, 10);
  private readonly basis = cameraBasis();
  private readonly target: V3 = [0, 0, 0];
  private frustum: Frustum = { left: -1, right: 1, top: 1, bottom: -1, k: 1 };
  private readonly tl = new SnapshotTimeline();
  private palette: ScenePalette = NEON_NIGHT;

  // static layers
  private readonly world = new Group();
  private readonly fieldMat = fieldMaterial();
  private readonly field: Mesh;
  private readonly slabMat = slabMaterial();
  private readonly slab: Mesh;
  private readonly rimBars: Mesh[] = [];
  private readonly rimGlowMat = rimGlowMaterial();
  private readonly rimGlow: Mesh;
  private readonly groundMat = groundMaterial();
  private readonly ground: Mesh;
  private readonly scenery = new Scenery();
  private readonly solvedMat: ReturnType<typeof decalMaterial>;
  private readonly solved: Mesh;

  // instanced layers
  private readonly tiles: InstancePool;
  private readonly obstacles: InstancePool;
  private readonly bodies: InstancePool;
  private readonly bodyMat: ReturnType<typeof bodyMaterial>;
  private readonly rotors: InstancePool;
  private readonly halos: InstancePool;
  private readonly pools: InstancePool; // glow pools on the floor (additive)
  private readonly shadows: InstancePool;
  private readonly markers: InstancePool; // rings, bursts (additive)
  private readonly links: LineSegments;
  /** Animal stickers standing on the drones' top faces (billboards). */
  private readonly toppers: InstancePool;
  /** Place cards: the wanted animal at the near corner of an occupied assigned tile, drawn over its drone. */
  private readonly cards: InstancePool;
  /** Animal stickers lying faintly on empty assigned tiles. */
  private readonly tileIcons: InstancePool;
  /** Toy animals: automatic, or forced with ?animals=on|off. */
  animals: "auto" | "on" | "off" = animalsOverride();

  private _selected: number | null = null;
  private _paused: number | null = null;
  private _links = false;
  private _highlight: Highlight | null = null;
  private _insets = { top: 0, bottom: 0 };
  private dirty = true;
  private lastVersion = -1;
  private wasAnimating = false;
  private size = { w: 0, h: 0, dpr: 0, key: "" };
  private picks: PickDrone[] = [];
  /** Level of detail: rounded cubes when a cell is big on screen, plain boxes (12 triangles) when small. */
  private readonly bodyGeom = {
    rounded: new RoundedBoxGeometry(DRONE_SIZE, DRONE_SIZE, DRONE_SIZE, 2, 0.1),
    plain: new BoxGeometry(DRONE_SIZE, DRONE_SIZE, DRONE_SIZE),
  };
  private readonly blockGeom = { rounded: new RoundedBoxGeometry(0.9, 0.55, 0.9, 2, 0.06), plain: new BoxGeometry(0.9, 0.55, 0.9) };
  private pad: Cell[] = [];
  /** Render every frame regardless (perf measurement). */
  forceContinuous = false;
  readonly stats: FrameStats = { frames: 0, rendered: 0, lastMs: 0, avgMs: 0 };

  constructor(private readonly canvas: HTMLCanvasElement) {
    // ?msaa=0 turns multisampling off (for measuring; software GL pays most for it).
    const msaa = new URLSearchParams(globalThis.location?.search ?? "").get("msaa") !== "0";
    this.gl = new WebGLRenderer({ canvas, antialias: msaa, alpha: false, powerPreference: "high-performance" });
    this.gl.outputColorSpace = LinearSRGBColorSpace; // no conversion: shaders write display values
    this.gl.autoClear = false;

    const b = this.basis;
    this.camera.up.set(0, 1, 0);

    // field: top plane, slab under it, rim bars, glow halo
    const fieldGeom = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.field = new Mesh(fieldGeom, this.fieldMat);
    this.slab = new Mesh(new BoxGeometry(1, 1, 1), this.slabMat);
    for (let i = 0; i < 4; i++) {
      const m = new Mesh(new BoxGeometry(1, 1, 1), this.slabMat);
      this.rimBars.push(m);
      this.world.add(m);
    }
    this.rimGlow = new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.rimGlowMat);
    this.rimGlow.renderOrder = 1;
    this.ground = new Mesh(new BufferGeometry(), this.groundMat);
    this.ground.geometry.setAttribute("position", new BufferAttribute(new Float32Array(12), 3));
    this.ground.geometry.setIndex([0, 2, 1, 1, 2, 3]);
    this.world.add(this.ground, this.slab, this.field, this.rimGlow);

    const flat = () => new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.tiles = new InstancePool(this.world, flat(), tileMaterial(), { aColor: 3, aFilled: 1 }, 64, 2);
    this.solvedMat = decalMaterial(solvedTexture());
    this.solved = new Mesh(flat(), this.solvedMat);
    this.solved.renderOrder = 2;
    this.solved.visible = false;
    this.world.add(this.solved);
    this.shadows = new InstancePool(this.world, flat(), radialMaterial(NormalBlending), { aColor: 4, aRing: 4 }, 64, 3);
    this.pools = new InstancePool(this.world, flat(), radialMaterial(AdditiveBlending), { aColor: 4, aRing: 4 }, 64, 4);
    this.markers = new InstancePool(this.world, flat(), radialMaterial(AdditiveBlending), { aColor: 4, aRing: 4 }, 64, 5);

    const p = this.palette;
    const atlas = digitAtlas();
    const body = this.bodyGeom.rounded;
    this.bodyMat = bodyMaterial(atlas, DRONE_SIZE, p.labelOnLit, p.labelOnDark);
    this.bodies = new InstancePool(this.world, body, this.bodyMat, { aColor: 3, aInfo: 2 }, 64);
    this.obstacles = new InstancePool(this.world, this.blockGeom.rounded, bodyMaterial(null, 1, p.labelOnLit, p.labelOnDark), { aColor: 3, aInfo: 2 }, 16);

    // rotors: four rings above the top face, merged into one geometry (one instance per drone)
    const h = DRONE_SIZE / 2;
    const ring = (x: number, z: number) => new RingGeometry(0.085, 0.112, 20).rotateX(-Math.PI / 2).translate(x, h + 0.035, z);
    const off = h * 0.86;
    const rotorGeom = mergeGeometries([ring(-off, -off), ring(off, -off), ring(-off, off), ring(off, off)])!;
    this.rotors = new InstancePool(this.world, rotorGeom, flatInstancedMaterial(NormalBlending), { aColor: 4 }, 64, 6);
    (this.rotors.mesh.material as { depthWrite: boolean }).depthWrite = false;

    // halos: camera-facing glow discs around lit bodies (a cheap bloom)
    const bill = new PlaneGeometry(1, 1).applyMatrix4(
      new Matrix4().makeBasis(new Vector3(...b.right), new Vector3(...b.up), new Vector3(...b.back)),
    );
    this.halos = new InstancePool(this.world, bill, radialMaterial(AdditiveBlending), { aColor: 4, aRing: 4 }, 64, 8);

    // animal stickers: billboards standing on their bottom edge, and flat floor decals
    const stand = new PlaneGeometry(1, 1)
      .translate(0, 0.5, 0)
      .applyMatrix4(new Matrix4().makeBasis(new Vector3(...b.right), new Vector3(...b.up), new Vector3(...b.back)));
    const animals = animalTexture();
    this.toppers = new InstancePool(this.world, stand, iconMaterial(animals, ATLAS_COLS, ATLAS_ROWS), { aIcon: 1, aColor: 4 }, 64, 9);
    this.cards = new InstancePool(this.world, stand, iconMaterial(animals, ATLAS_COLS, ATLAS_ROWS, false), { aIcon: 1, aColor: 4 }, 16, 10);
    this.tileIcons = new InstancePool(this.world, flat(), iconMaterial(animals, ATLAS_COLS, ATLAS_ROWS), { aIcon: 1, aColor: 4 }, 16, 2);

    this.links = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false }));
    this.links.renderOrder = 7;
    this.links.frustumCulled = false;
    this.world.add(this.links);

    // Redraw the glyphs once the display font is in (the theme self-hosts Fredoka; falls back to system fonts).
    void displayFontReady().then(() => {
      const old = this.bodyMat.uniforms.uAtlas!.value as { dispose(): void } | null;
      this.bodyMat.uniforms.uAtlas!.value = digitAtlas();
      old?.dispose();
      const oldS = this.solvedMat.uniforms.uMap!.value as { dispose(): void };
      this.solvedMat.uniforms.uMap!.value = solvedTexture();
      oldS.dispose();
      this.dirty = true;
    });

    this.scene.add(this.world);
    this.bgScene.add(this.scenery.group);
    this.applyPalette();
  }

  // ------------------------------------------------------------ Renderer props (setting one redraws)

  get selected(): number | null {
    return this._selected;
  }
  set selected(v: number | null) {
    if (v !== this._selected) this.dirty = true;
    this._selected = v;
  }
  get pausedDrone(): number | null {
    return this._paused;
  }
  set pausedDrone(v: number | null) {
    if (v !== this._paused) this.dirty = true;
    this._paused = v;
  }
  /** Plan rows hovered in the Briefing: floor rings on their cells, a ring under their drones. */
  get highlight(): Highlight | null {
    return this._highlight;
  }
  set highlight(v: Highlight | null) {
    if (v !== this._highlight) this.dirty = true;
    this._highlight = v;
  }
  get showLinks(): boolean {
    return this._links;
  }
  set showLinks(v: boolean) {
    if (v !== this._links) this.dirty = true;
    this._links = v;
  }
  get insets(): { top: number; bottom: number } {
    return this._insets;
  }
  set insets(v: { top: number; bottom: number }) {
    this._insets = { ...v };
    this.size.key = ""; // re-fit
    this.dirty = true;
  }

  /** Launch pad cells (from the level's spawn config; empty for none). */
  setPad(cells: readonly Cell[]): void {
    this.pad = [...cells];
    this.lastVersion = -1; // rebuild the floor tiles
    this.dirty = true;
  }

  /** Swap colours (theme change). */
  setPalette(p: ScenePalette): void {
    this.palette = p;
    this.applyPalette();
    this.size.key = "";
    this.dirty = true;
  }

  private applyPalette(): void {
    const p = this.palette;
    const fu = this.fieldMat.uniforms;
    setVec(fu.uField!, p.field);
    setVec(fu.uFieldFar!, p.fieldFar);
    setVec(fu.uGrid!, p.gridLine);
    setVec(fu.uRim!, p.fieldEdge);
    for (const u of [this.slabMat.uniforms, this.rimGlowMat.uniforms]) {
      setVec(u.uRim!, p.fieldEdge);
      setVec(u.uRimNear!, p.rimNear);
    }
    setVec(this.groundMat.uniforms.uGround!, p.ground);
    setVec(this.groundMat.uniforms.uHorizon!, p.skyMid);
    setVec(this.solvedMat.uniforms.uColor!, p.solved);
    (this.links.material as LineBasicMaterial).color.setRGB(...rgb01(p.link));
    this.gl.setClearColor(p.background, 1);
  }

  // ------------------------------------------------------------ snapshots and hit-testing

  push(snap: WorldSnapshot, now: number, glideMs: number): void {
    this.tl.push(snap, now, glideMs);
  }

  /** The field cell under a canvas-relative CSS position (ray onto the field plane). */
  cellAt(px: number, py: number): Cell | null {
    const s = this.tl.cur;
    if (!s) return null;
    const hit = rayPlaneY(screenRay(px, py, this.target, this.basis, this.frustum), 0);
    return hit ? worldToCell(hit[0], hit[2], s.width, s.height) : null;
  }

  /** The drone under a canvas-relative CSS position: the nearest body the ray hits, else the drone in the cell under it. */
  droneAt(px: number, py: number): number | null {
    const s = this.tl.cur;
    if (!s) return null;
    const id = pickDrone(screenRay(px, py, this.target, this.basis, this.frustum), this.picks);
    if (id !== null) return id;
    const c = this.cellAt(px, py);
    return c ? (s.drones.find((d) => d.x === c.x && d.y === c.y)?.id ?? null) : null;
  }

  /** CSS px (canvas-relative) of a drone's drawn top-face centre, for tests and tools. */
  droneScreenPos(id: number): { px: number; py: number } | null {
    const d = this.picks.find((q) => q.id === id);
    if (!d) return null;
    const p = new Vector3(d.X, d.hover + DRONE_SIZE, d.Z).project(this.camera);
    return { px: ((p.x + 1) / 2) * this.size.w, py: ((1 - p.y) / 2) * this.size.h };
  }

  /** CSS px per world unit (cell) at the current fit. */
  get cellPx(): number {
    return this.frustum.k;
  }

  // ------------------------------------------------------------ frame

  draw(now: number): void {
    this.stats.frames++;
    const resized = this.checkSize();
    const s = this.tl.cur;
    const fresh = this.tl.version !== this.lastVersion;
    const crashT = this.tl.crashFx ? now - this.tl.crashFx.start : null;
    const solvedT = this.tl.solvedFx ? now - this.tl.solvedFx.start : null;
    const animating = this.tl.gliding(now) || crashT !== null || (solvedT !== null && solvedT < 4500) || this.forceContinuous;
    if (!resized && !fresh && !this.dirty && !animating && !this.wasAnimating) return;
    this.wasAnimating = animating;
    this.dirty = false;
    const t0 = performance.now();

    if (s) {
      if (fresh || resized) this.layoutWorld(s);
      if (fresh) {
        this.lastVersion = this.tl.version;
        this.buildStatic(s);
      }
      this.buildDrones(s, now, crashT);
      this.solved.visible = solvedT !== null;
      if (solvedT !== null) this.solvedMat.uniforms.uAlpha!.value = Math.min(1, solvedT / 450) * (0.85 + 0.15 * Math.sin(solvedT / 260));
      this.rimGlowMat.uniforms.uStrength!.value = this.palette.glow ? 1 : 0;
      this.scenery.fireworks(solvedT);
    }
    this.world.visible = !!s;
    this.gl.clear();
    this.gl.render(this.bgScene, this.bgCamera);
    this.gl.clearDepth();
    this.gl.render(this.scene, this.camera);

    const ms = performance.now() - t0;
    this.stats.rendered++;
    this.stats.lastMs = ms;
    this.stats.avgMs = this.stats.avgMs ? this.stats.avgMs * 0.9 + ms * 0.1 : ms;
  }

  /** Resize the drawing buffer to the canvas's CSS size and device pixel ratio. True if it changed. */
  private checkSize(): boolean {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const s = this.tl.cur;
    const key = `${w}x${h}@${dpr}:${s?.width}x${s?.height}`;
    if (key === this.size.key) return false;
    if (w !== this.size.w || h !== this.size.h || dpr !== this.size.dpr) {
      this.gl.setPixelRatio(dpr);
      this.gl.setSize(w, h, false);
    }
    this.size = { w, h, dpr, key };
    this.bgCamera.right = w;
    this.bgCamera.bottom = -h;
    this.bgCamera.updateProjectionMatrix();
    return true;
  }

  /** Fit the camera to the field, place the horizon, ground, slab and rim. */
  private layoutWorld(s: WorldSnapshot): void {
    const { w: W, h: H } = this.size;
    const fw = s.width;
    const fh = s.height;
    const b = this.basis;
    const reserve = skyReserve(H);
    // Fit the field, its rim and slab, hovering drones, and any crash cell off the map.
    const ex = fw / 2 + RIM + 0.1;
    const ez = fh / 2 + RIM + 0.1;
    const pts: V3[] = [];
    for (const [x, z] of [[-ex, -ez], [ex, -ez], [-ex, ez], [ex, ez]] as const) pts.push([x, DRONE_TOP, z], [x, -SLAB, z]);
    for (const c of s.crash ?? []) {
      for (const p of c.cells) {
        const { X, Z } = cellToWorld(p.x, p.y, fw, fh);
        pts.push([X - 0.6, DRONE_TOP, Z - 0.6], [X + 0.6, 0, Z + 0.6]);
      }
    }
    const f = fitFrustum(pts, this.target, b, {
      width: W,
      height: H,
      insets: { top: this._insets.top + reserve, bottom: this._insets.bottom },
      margin: 14,
    });
    this.frustum = f;
    const span = Math.max(fw, fh);
    const D = 100 + span * 2;
    const cam = this.camera;
    cam.position.set(b.back[0] * D, b.back[1] * D, b.back[2] * D);
    cam.lookAt(0, 0, 0);
    cam.left = f.left;
    cam.right = f.right;
    cam.top = f.top;
    cam.bottom = f.bottom;
    cam.near = Math.max(0.1, D - span * 2 - 20);
    cam.far = D + span * 2 + 20;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    // Horizon: the ground line that projects to y = horizonY px.
    const horizonY = Math.max(24, this._insets.top + reserve * 0.92);
    const vy = f.top - horizonY / f.k;
    const dist = (vy - GROUND_Y * b.up[1]) / b.back[1]; // along the horizontal forward
    const hf: V3 = [-b.back[0], 0, -b.back[2]];
    const hl = Math.hypot(hf[0], hf[2]);
    hf[0] /= hl;
    hf[2] /= hl;
    const A = (W / f.k) * 1.5 + span; // half width along screen right
    const near = -(span * 2 + H / f.k);
    const g = this.ground.geometry.getAttribute("position") as BufferAttribute;
    let i = 0;
    for (const bb of [near, dist]) {
      for (const a of [-A, A]) {
        g.setXYZ(i++, b.right[0] * a + hf[0] * bb, GROUND_Y, b.right[2] * a + hf[2] * bb);
      }
    }
    g.needsUpdate = true;
    this.ground.geometry.computeBoundingSphere();
    this.ground.frustumCulled = false;
    this.groundMat.uniforms.uFwd!.value = [hf[0], hf[2]];
    this.groundMat.uniforms.uFar!.value = dist;
    this.scenery.layout(W, H, horizonY, this.palette);

    // field, slab, rim
    this.field.scale.set(fw, 1, fh);
    this.fieldMat.uniforms.uSize!.value = [fw, fh];
    this.fieldMat.uniforms.uGridAlpha!.value = Math.min(1, Math.max(0, (f.k - 5) / 7));
    this.slab.scale.set(fw + 2 * RIM, SLAB, fh + 2 * RIM);
    this.slab.position.set(0, -SLAB / 2 - 0.04, 0); // top face well under the field: no z-fighting
    const su = this.slabMat.uniforms;
    su.uHalfZ!.value = fh / 2;
    su.uTop!.value = 0.05;
    su.uDepth!.value = SLAB + 0.05;
    const rw = Math.max(RIM, 4 / f.k); // at least 4 px wide on big maps
    const rh = 0.06; // rim bars stand slightly proud of the floor
    const [n, sth, e, wst] = this.rimBars as [Mesh, Mesh, Mesh, Mesh];
    n.scale.set(fw + 2 * rw, rh, rw);
    n.position.set(0, rh / 2 - 0.01, -fh / 2 - rw / 2);
    sth.scale.set(fw + 2 * rw, rh, rw);
    sth.position.set(0, rh / 2 - 0.01, fh / 2 + rw / 2);
    e.scale.set(rw, rh, fh);
    e.position.set(fw / 2 + rw / 2, rh / 2 - 0.01, 0);
    wst.scale.set(rw, rh, fh);
    wst.position.set(-fw / 2 - rw / 2, rh / 2 - 0.01, 0);
    this.slab.scale.set(fw + 2 * rw, SLAB, fh + 2 * rw);
    const halo = 120 / f.k; // the halo fades over ~120 px whatever the map size
    this.rimGlowMat.uniforms.uFall!.value = f.k / 22;
    this.rimGlow.scale.set(fw + 2 * halo, 1, fh + 2 * halo);
    this.rimGlow.position.y = GROUND_Y + 0.01;
    this.rimGlowMat.uniforms.uHalf!.value = [fw / 2 + rw, fh / 2 + rw];
    const sw = Math.min(fw * 0.62, fh * 2.2);
    this.solved.scale.set(sw, 1, sw / 4);
    this.solved.position.set(0, 0.004, 0);
    const lod = f.k >= 16 ? "rounded" : "plain";
    this.bodies.setGeometry(this.bodyGeom[lod]);
    this.obstacles.setGeometry(this.blockGeom[lod]);
  }

  /** Per-snapshot layers: ghost tiles, crash cells, pad, obstacles. */
  private buildStatic(s: WorldSnapshot): void {
    const p = this.palette;
    const t = this.tiles;
    t.begin();
    const tile = (x: number, y: number, rgb: [number, number, number], filled: number, inset = 0.1) => {
      const { X, Z } = cellToWorld(x, y, s.width, s.height);
      const i = t.add();
      t.setTS(i, X, 0.003, Z, 1 - inset, 1, 1 - inset);
      t.set("aColor", i, ...rgb);
      t.set("aFilled", i, filled);
    };
    for (const c of this.pad) tile(c.x, c.y, rgb01(p.pad), -1, 0.08);
    const held = heldTargets(s);
    (s.goal.targets ?? []).forEach((c, i) => tile(c.x, c.y, [c.color[0] / 255, c.color[1] / 255, c.color[2] / 255], held.has(i) ? 1 : 0));
    for (const c of s.crash ?? []) for (const q of c.cells) tile(q.x, q.y, rgb01(p.crash), 0.8, 0.04);
    t.end();

    // faint animals on empty assigned tiles (occupied ones get a place card in buildDrones)
    const ti = this.tileIcons;
    ti.begin();
    if (this.animalsOn(s)) {
      const occupied = new Set<number>();
      for (const d of s.drones) if (d.alive) occupied.add(d.y * s.width + d.x);
      for (const c of s.goal.targets ?? []) {
        if (c.drone === undefined || occupied.has(c.y * s.width + c.x)) continue;
        const { X, Z } = cellToWorld(c.x, c.y, s.width, s.height);
        const i = ti.add();
        ti.setTS(i, X, 0.005, Z, 0.66, 1, 0.66);
        ti.set("aIcon", i, animalIndex(c.drone));
        ti.set("aColor", i, 1, 1, 1, 0.7);
      }
    }
    ti.end();

    const o = this.obstacles;
    o.begin();
    const oc = rgb01(p.obstacle);
    for (let k = 0; k < s.obstacles.length; k += 2) {
      const { X, Z } = cellToWorld(s.obstacles[k]!, s.obstacles[k + 1]!, s.width, s.height);
      const i = o.add();
      o.setTS(i, X, 0.275, Z, 1, 1, 1);
      o.set("aColor", i, ...oc);
      o.set("aInfo", i, 0, 0);
    }
    o.end();
  }

  /** Animals are drawn when the level assigns cells or has few drones, and cells are big enough to read them. */
  private animalsOn(s: WorldSnapshot): boolean {
    if (this.frustum.k < 14 && this.animals !== "on") return false;
    return showAnimals(s.drones.length, !!s.goal.targets?.some((c) => c.drone !== undefined), this.animals);
  }

  /** Toppers on drones, place cards (and a crash-coloured ring when the wrong drone is there) on occupied assigned tiles. */
  private buildAnimals(s: WorldSnapshot, where: Map<number, { X: number; Z: number; hover: number }>): void {
    const T = this.toppers;
    const C = this.cards;
    T.begin();
    C.begin();
    if (this.animalsOn(s)) {
      const top = DRONE_SIZE;
      for (const d of s.drones) {
        const q = where.get(d.id)!;
        const i = T.add();
        // standing on the far-left corner of the top face, clear of the id in the middle
        T.setTS(i, q.X - 0.2, q.hover + top - 0.02, q.Z - 0.27, 0.46, 0.46, 0.46);
        T.set("aIcon", i, animalIndex(d.id));
        T.set("aColor", i, 1, 1, 1, d.alive ? 1 : 0.55);
      }
      const at = new Map<number, DroneSnapshot>();
      for (const d of s.drones) if (d.alive) at.set(d.y * s.width + d.x, d);
      for (const c of s.goal.targets ?? []) {
        if (c.drone === undefined) continue;
        const d = at.get(c.y * s.width + c.x);
        if (!d) continue;
        const { X, Z } = cellToWorld(c.x, c.y, s.width, s.height);
        const i = C.add();
        // a place card at the tile's near-right corner, in front of the drone
        C.setTS(i, X + 0.36, 0.01, Z + 0.42, 0.38, 0.38, 0.38);
        C.set("aIcon", i, animalIndex(c.drone));
        C.set("aColor", i, 1, 1, 1, 1);
      }
    }
    T.end();
    C.end();
  }

  /** Drones and everything that follows them: bodies, rotors, halos, glow pools, shadows, markers, links. */
  private buildDrones(s: WorldSnapshot, now: number, crashT: number | null): void {
    const p = this.palette;
    const k = this.frustum.k;
    const showRotors = k >= 12;
    this.bodyMat.uniforms.uLabel!.value = Math.min(1, Math.max(0, (k - 13) / 7));
    const body = rgb01(p.droneBody);
    const dead = rgb01(p.droneDead);
    const crash = rgb01(p.crash);
    const rotor = rgb01(p.rotor);
    const shadow = rgb01(p.shadow);
    const crashed = this.tl.crashFx?.drones;
    const pulse = crashT === null ? 0 : 0.5 + 0.5 * Math.sin(crashT / 140);
    const B = this.bodies;
    const R = this.rotors;
    const Hh = this.halos;
    const P = this.pools;
    const S = this.shadows;
    for (const pool of [B, R, Hh, P, S]) pool.begin();
    const picks: PickDrone[] = [];
    const where = new Map<number, { X: number; Z: number; hover: number }>();
    for (const d of s.drones) {
      const q = this.tl.pos(d, now);
      const { X, Z } = cellToWorld(q.x, q.y, s.width, s.height);
      const isCrashed = crashed?.has(d.id) ?? false;
      const hover = d.alive ? DRONE_HOVER : 0.01;
      where.set(d.id, { X, Z, hover });
      picks.push({ id: d.id, X, Z, hover });
      const lit = d.alive && d.led[0] + d.led[1] + d.led[2] >= 30;
      let c: [number, number, number];
      if (isCrashed) c = mix(lit ? led01(d) : body, crash, 0.55 + 0.45 * pulse);
      else if (!d.alive) c = dead;
      else c = lit ? led01(d) : body;
      const i = B.add();
      B.setTS(i, X, hover + DRONE_SIZE / 2, Z, 1, 1, 1);
      B.set("aColor", i, ...c);
      B.set("aInfo", i, d.id, 1);
      if (showRotors) {
        const r = R.add();
        R.setTS(r, X, hover + DRONE_SIZE / 2, Z, 1, 1, 1);
        R.set("aColor", r, ...(d.alive ? rotor : dead), d.alive ? 0.7 : 0.35);
      }
      const sh = S.add();
      S.setTS(sh, X, 0.006, Z, 0.95, 1, 0.95);
      S.set("aColor", sh, ...shadow, d.alive ? 0.7 : 0.45);
      S.set("aRing", sh, 1, 0, 0, 1.3);
      if ((lit || isCrashed) && p.glow) {
        const glow = isCrashed ? crash : c;
        const a = isCrashed ? 0.4 + 0.5 * pulse : 0.5;
        const g = P.add();
        P.setTS(g, X, 0.008, Z, 1.7, 1, 1.7);
        P.set("aColor", g, ...glow, a);
        P.set("aRing", g, 1, 0, 0, 1.8);
        const h = Hh.add();
        Hh.setTS(h, X, hover + DRONE_SIZE / 2, Z, 1.45, 1.45, 1.45);
        Hh.set("aColor", h, ...glow, isCrashed ? 0.5 + 0.4 * pulse : 0.38);
        Hh.set("aRing", h, 1, 0, 0, 2.2);
      }
    }
    for (const pool of [B, R, Hh, P, S]) pool.end();
    this.picks = picks;
    this.buildAnimals(s, where);
    this.buildMarkers(s, where, now, crashT);
    this.buildLinks(s, where);
  }

  /** Floor rings: selection, neighbours, paused, errors; crash shock rings and sparks. */
  private buildMarkers(s: WorldSnapshot, where: Map<number, { X: number; Z: number; hover: number }>, now: number, crashT: number | null): void {
    const p = this.palette;
    const M = this.markers;
    M.begin();
    const ring = (X: number, y: number, Z: number, diam: number, color: string | [number, number, number], alpha: number, thick: number, dashes = 0, phase = 0) => {
      const i = M.add();
      M.setTS(i, X, y, Z, diam, 1, diam);
      M.set("aColor", i, ...(typeof color === "string" ? rgb01(color) : color), alpha);
      M.set("aRing", i, thick, dashes, phase, 1);
    };
    const sel = this._selected;
    if (sel !== null && where.has(sel)) {
      for (const id of neighboursOf(s.links, sel)) {
        const q = where.get(id);
        if (!q) continue;
        ring(q.X, 0.012, q.Z, 1.0, p.link, 0.95, 0.16);
        ring(q.X, 0.011, q.Z, 1.0, p.link, 0.22, 1, 0, 0); // tinted fill
      }
      const q = where.get(sel)!;
      ring(q.X, 0.014, q.Z, 1.12, p.selection, 1, 0.14);
      ring(q.X, 0.013, q.Z, 1.5, p.selection, 0.35, 1);
    }
    const hl = this._highlight;
    if (hl) {
      for (const c of hl.cells) {
        const { X, Z } = cellToWorld(c.x, c.y, s.width, s.height);
        ring(X, 0.0125, Z, 0.98, p.selection, 0.9, 0.1);
        ring(X, 0.0115, Z, 0.98, p.selection, 0.14, 1);
      }
      for (const id of hl.drones) {
        const q = where.get(id);
        if (q) ring(q.X, 0.015, q.Z, 1.3, p.selection, 0.85, 0.1);
      }
    }
    const pd = this._paused;
    if (pd !== null && where.has(pd)) {
      const q = where.get(pd)!;
      ring(q.X, 0.016, q.Z, 1.34, p.paused, 1, 0.13, 12, 0);
    }
    // assigned tiles held by the wrong drone: a crash-coloured ring around the place card
    if (this.animalsOn(s)) {
      for (const w of s.goal.wrongDrone ?? []) {
        const { X, Z } = cellToWorld(w.x, w.y, s.width, s.height);
        ring(X + 0.36, 0.02, Z + 0.42, 0.56, p.crash, 0.95, 0.24);
      }
    }
    for (const d of s.drones) {
      if (d.lastError && d.alive && d.lastError.tick === s.tick) {
        const q = where.get(d.id)!;
        ring(q.X, 0.015, q.Z, 0.96, p.paused, 0.9, 0.1);
      }
    }
    if (crashT !== null && s.crash) {
      const roots = s.crash.filter((c) => c.reason !== "blocked");
      const y = DRONE_HOVER + DRONE_SIZE / 2;
      for (const c of roots.length ? roots : s.crash) {
        for (const cell of c.cells) {
          const { X, Z } = cellToWorld(cell.x, cell.y, s.width, s.height);
          if (crashT < 1400) {
            for (let k = 0; k < 3; k++) {
              const a = (crashT - k * 180) / 900;
              if (a <= 0 || a >= 1) continue;
              ring(X, y, Z, 0.8 + a * 5.2, k === 0 ? p.crash : p.crash2, 1 - a, 0.12 * (1 - a) + 0.03);
            }
            const a = Math.min(1, crashT / 700);
            const sp = rgb01(p.spark);
            for (let k = 0; k < 12; k++) {
              const ang = (k / 12) * Math.PI * 2 + 0.3;
              const r = 0.4 + a * 1.6;
              ring(X + Math.cos(ang) * r, y, Z + Math.sin(ang) * r, 0.22 * (1 - a) + 0.05, sp, 1 - a, 1);
            }
            ring(X, y, Z, 2.4, p.crash, 0.7 * (1 - a), 1);
          } else {
            const a = ((crashT - 1400) % 1600) / 1600;
            ring(X, 0.02, Z, 1.2 + a * 2.4, p.crash, 0.75 * (1 - a), 0.08, 16, a * 0.5);
          }
        }
      }
    }
    void now;
    M.end();
  }

  private buildLinks(s: WorldSnapshot, where: Map<number, { X: number; Z: number; hover: number }>): void {
    if (!this._links) {
      this.links.visible = false;
      return;
    }
    const y = DRONE_HOVER + DRONE_SIZE * 0.5;
    const n = s.links.length / 2;
    const arr = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) {
      const a = where.get(s.links[2 * i]!);
      const b = where.get(s.links[2 * i + 1]!);
      if (!a || !b) continue;
      arr.set([a.X, y, a.Z, b.X, y, b.Z], i * 6);
    }
    this.links.geometry.setAttribute("position", new BufferAttribute(arr, 3));
    this.links.visible = true;
  }

  dispose(): void {
    this.gl.dispose();
  }
}

function led01(d: DroneSnapshot): [number, number, number] {
  return [d.led[0] / 255, d.led[1] / 255, d.led[2] / 255];
}

function mix(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
