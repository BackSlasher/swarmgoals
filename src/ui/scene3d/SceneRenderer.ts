// The 3D view (Three.js, WebGL2): a neon dance floor seen from an orthographic
// camera the player can orbit around the field's centre, pan and zoom
// (OrbitControls; Home or 0 resets), drones as glowing toy cubes. Implements the same
// Renderer interface as the 2D schematic. Reads snapshots only.
//
// Draw calls are per layer, not per drone: bodies, rotors, halos, glow pools,
// shadows, tiles and markers are instanced. draw() renders only when something
// changed or animates (glides, crash pulse, solved fireworks).
//
// An x / y arrow pair lies on the floor from just outside the origin corner,
// with a small "(0, 0)" beside its start, turned to read upright from wherever
// the camera is (axes3d.ts); the default framing fits them.

import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  ColorManagement,
  CylinderGeometry,
  DoubleSide,
  Group,
  LinearSRGBColorSpace,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  OrthographicCamera,
  PlaneGeometry,
  RingGeometry,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Cell, DroneSnapshot, WorldSnapshot } from "../../engine/types";
import { ATLAS_COLS, ATLAS_ROWS, animalIndex, animalsOverride, showAnimals } from "../animals";
import type { DrawnAxes } from "../axes";
import { AXIS_GLYPHS, type AxisLayout3D, axisLayout3d, GLYPH_ASPECT } from "./axes3d";
import { type CellRect, commRangeRect, type Highlight, type Renderer } from "../rendererApi";
import {
  basisFromMatrix,
  type CameraBasis,
  cameraBasis,
  cellToWorld,
  DRONE_HOVER,
  DRONE_SIZE,
  DRONE_TOP,
  GROUND_BODY,
  GROUND_HOVER,
  RACK_LIFT,
  RACK_TRAY,
  WHEEL_RADIUS,
  fitFrustum,
  type Frustum,
  frustumFromCamera,
  MIN_ELEVATION_DEG,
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
  iconMaterial,
  radialMaterial,
  rangeMaterial,
  rimGlowMaterial,
  setVec,
  slabMaterial,
  tileMaterial,
} from "./materials";
import { NEON_NIGHT, rgb01, type ScenePalette } from "./palette";
import { InstancePool } from "./pool";
import { Scenery } from "./scenery";
import type { Decal } from "../../levels/schema";
import { animalTexture, axisAtlas, decalTexture, digitAtlas, displayFontReady, solvedTexture } from "./textures";
import { heldTargets, LOST_FX_MS, neighboursOf, SnapshotTimeline } from "./timeline";

ColorManagement.enabled = false; // colours are display values throughout the scene

const SLAB = 0.45; // field slab thickness
const RIM = 0.14; // rim bar width
const GROUND_Y = -SLAB - 0.25;

/**
 * Room left above the field in the default framing, CSS px: there the far
 * fairground, the horizon and the sky show (scenery.ts). It is only framing:
 * zoomed in or panned, the field may use it.
 */
function frameHeadroom(viewH: number): number {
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

/** A camera pose (SceneRenderer.cameraPose): unit direction from the target, the target, the zoom. */
export interface CameraPose {
  dir: V3;
  target: V3;
  zoom: number;
}

export class SceneRenderer implements Renderer {
  private readonly gl: WebGLRenderer;
  private readonly scene = new Scene();
  /** The fairground around the field, drawn first in its own pass (the field always draws over it). */
  private readonly bgScene = new Scene();
  private readonly camera = new OrthographicCamera();
  /** The default view; the player orbits, pans and zooms away from it. */
  private readonly home = cameraBasis();
  /** The live camera's axes, orbit target and frustum (read back from the camera; picking uses them). */
  private basis: CameraBasis = cameraBasis();
  private target: V3 = [0, 0, 0];
  private frustum: Frustum = { left: -1, right: 1, top: 1, bottom: -1, k: 1 };
  private controls: OrbitControls | null = null;
  /** Camera distance from the target (orthographic: only the clip planes care). */
  private camDist = 1000;
  /** The camera moved: re-read it and re-lay the view-dependent layers. */
  private viewDirty = true;
  /** Field size the view was last reset for (a different field resets it). */
  private fieldKey = "";
  private billboardKey = "";
  /** Called when the player moves the camera or the view is reset. */
  onViewChange: (() => void) | null = null;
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
  private readonly scenery = new Scenery(GROUND_Y);
  /** Scenery clock: advances by rendered frames only (it rests when the scene is idle). */
  private lastFrame = 0;
  private readonly solvedMat: ReturnType<typeof decalMaterial>;
  private readonly solved: Mesh;
  /** Floor scenery from the level file (src/ui/decals.ts): one textured quad over the field. */
  private decals: Decal[] = [];
  private decalKey = "";
  private readonly decalMat = decalMaterial(new Texture());
  readonly decalMesh: Mesh;
  /** The selected drone's comm range: one flat square on the floor, under the tiles. */
  private readonly rangeMat = rangeMaterial();
  private readonly range: Mesh;
  /** The comm range square as last laid (cells), or null when hidden; read by tests. */
  drawnCommRange: CellRect | null = null;

  // instanced layers
  private readonly tiles: InstancePool;
  private readonly obstacles: InstancePool;
  /** Pallets (Act 2's object layer): low wooden crates on a base board. */
  private readonly pallets: InstancePool;
  /** Shelves (Act 2's object layer): racks on four legs, tall enough for a ground drone to drive under. */
  private readonly racks: InstancePool;
  /** Ground robots' wheels: four per robot, merged into one geometry. */
  private readonly wheels: InstancePool;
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
  /** The "(0, 0)" label and the x / y letters: glyphs lying on the floor (turned to the camera in layoutWorld). */
  private readonly axisGlyphs: InstancePool;
  private readonly axisGlyphMat: ReturnType<typeof iconMaterial>;
  /** The x / y arrows on the floor. */
  private readonly axisArrows: Mesh;
  private axes: AxisLayout3D | null = null;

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
  /** The x / y arrows and the "(0, 0)" label (off in demo mode). Set before the first frame. */
  showAxes = true;
  readonly stats: FrameStats = { frames: 0, rendered: 0, lastMs: 0, avgMs: 0 };

  constructor(private readonly canvas: HTMLCanvasElement) {
    // ?msaa=0 turns multisampling off (for measuring; software GL pays most for it).
    const msaa = new URLSearchParams(globalThis.location?.search ?? "").get("msaa") !== "0";
    this.gl = new WebGLRenderer({ canvas, antialias: msaa, alpha: false, powerPreference: "high-performance" });
    this.gl.outputColorSpace = LinearSRGBColorSpace; // no conversion: shaders write display values
    this.gl.autoClear = false;

    this.camera.up.set(0, 1, 0);
    this.placeHomeCamera();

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
    this.world.add(this.slab, this.field, this.rimGlow);

    const flat = () => new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.tiles = new InstancePool(this.world, flat(), tileMaterial(), { aColor: 3, aFilled: 1 }, 64, 2);
    this.solvedMat = decalMaterial(solvedTexture());
    this.solved = new Mesh(flat(), this.solvedMat);
    this.solved.renderOrder = 2;
    this.solved.visible = false;
    this.world.add(this.solved);
    this.decalMesh = new Mesh(flat(), this.decalMat);
    this.decalMesh.renderOrder = 1.2; // over the field, under the comm range, tiles and everything else
    this.decalMesh.visible = false;
    this.world.add(this.decalMesh);
    this.range = new Mesh(flat(), this.rangeMat);
    this.range.renderOrder = 1.5; // over the field, under the tiles, pad and crash cells
    this.range.visible = false;
    this.world.add(this.range);
    this.shadows = new InstancePool(this.world, flat(), radialMaterial(NormalBlending), { aColor: 4, aRing: 4 }, 64, 3);
    this.pools = new InstancePool(this.world, flat(), radialMaterial(AdditiveBlending), { aColor: 4, aRing: 4 }, 64, 4);
    this.markers = new InstancePool(this.world, flat(), radialMaterial(AdditiveBlending), { aColor: 4, aRing: 4 }, 64, 5);

    const p = this.palette;
    const atlas = digitAtlas();
    const body = this.bodyGeom.rounded;
    this.bodyMat = bodyMaterial(atlas, DRONE_SIZE, p.labelOnLit, p.labelOnDark);
    this.bodies = new InstancePool(this.world, body, this.bodyMat, { aColor: 3, aInfo: 2 }, 64);
    const plainMat = bodyMaterial(null, 1, p.labelOnLit, p.labelOnDark);
    this.obstacles = new InstancePool(this.world, this.blockGeom.rounded, plainMat, { aColor: 3, aInfo: 2 }, 16);
    // a pallet: a base board with a crate on it, both in the pallet colour (the shading tells them apart)
    const flatIndex = (g: BufferGeometry) => (g.index ? g.toNonIndexed() : g); // mergeGeometries needs all indexed or none
    const palletGeom = mergeGeometries([flatIndex(new BoxGeometry(0.84, 0.1, 0.84).translate(0, 0.05, 0)), flatIndex(new RoundedBoxGeometry(0.7, 0.36, 0.7, 2, 0.04).translate(0, 0.1 + 0.18, 0))])!;
    this.pallets = new InstancePool(this.world, palletGeom, plainMat, { aColor: 3, aInfo: 2 }, 16);
    // a rack: four legs, a tray above a ground drone's body, two crates on the tray
    const leg = (x: number, z: number) => flatIndex(new BoxGeometry(0.08, RACK_TRAY, 0.08).translate(x, RACK_TRAY / 2, z));
    const L = 0.39;
    const rackGeom = mergeGeometries([
      leg(-L, -L),
      leg(L, -L),
      leg(-L, L),
      leg(L, L),
      flatIndex(new RoundedBoxGeometry(0.88, 0.07, 0.88, 2, 0.02).translate(0, RACK_TRAY + 0.035, 0)),
      flatIndex(new RoundedBoxGeometry(0.34, 0.22, 0.3, 2, 0.03).translate(-0.18, RACK_TRAY + 0.07 + 0.11, -0.1)),
      flatIndex(new RoundedBoxGeometry(0.3, 0.16, 0.34, 2, 0.03).translate(0.2, RACK_TRAY + 0.07 + 0.08, 0.14)),
    ])!;
    this.racks = new InstancePool(this.world, rackGeom, plainMat, { aColor: 3, aInfo: 2 }, 16);
    // wheels: short cylinders along x at the four bottom corners of a ground robot's body
    const wheel = (x: number, z: number) => new CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.09, 16).rotateZ(Math.PI / 2).translate(x, WHEEL_RADIUS, z);
    const wx = DRONE_SIZE / 2 + 0.03; // just outside the body, so the wheels show from above
    const wz = DRONE_SIZE * 0.3;
    this.wheels = new InstancePool(this.world, mergeGeometries([wheel(-wx, -wz), wheel(wx, -wz), wheel(-wx, wz), wheel(wx, wz)])!, plainMat, { aColor: 3, aInfo: 2 }, 16);

    // rotors: four rings above the top face, merged into one geometry (one instance per drone)
    const h = DRONE_SIZE / 2;
    const ring = (x: number, z: number) => new RingGeometry(0.085, 0.112, 20).rotateX(-Math.PI / 2).translate(x, h + 0.035, z);
    const off = h * 0.86;
    const rotorGeom = mergeGeometries([ring(-off, -off), ring(off, -off), ring(-off, off), ring(off, off)])!;
    this.rotors = new InstancePool(this.world, rotorGeom, flatInstancedMaterial(NormalBlending), { aColor: 4 }, 64, 6);
    (this.rotors.mesh.material as { depthWrite: boolean }).depthWrite = false;

    // halos: camera-facing glow discs around lit bodies (a cheap bloom); turned to the camera in orientBillboards
    const bill = new PlaneGeometry(1, 1);
    this.halos = new InstancePool(this.world, bill, radialMaterial(AdditiveBlending), { aColor: 4, aRing: 4 }, 64, 8);

    // animal stickers: billboards standing on their bottom edge, and flat floor decals
    const stand = new PlaneGeometry(1, 1);
    const animals = animalTexture();
    this.toppers = new InstancePool(this.world, stand, iconMaterial(animals, ATLAS_COLS, ATLAS_ROWS), { aIcon: 1, aColor: 4 }, 64, 9);
    this.cards = new InstancePool(this.world, stand, iconMaterial(animals, ATLAS_COLS, ATLAS_ROWS, false), { aIcon: 1, aColor: 4 }, 16, 10);
    this.tileIcons = new InstancePool(this.world, flat(), iconMaterial(animals, ATLAS_COLS, ATLAS_ROWS), { aIcon: 1, aColor: 4 }, 16, 2);

    this.axisGlyphMat = iconMaterial(axisAtlas(), AXIS_GLYPHS.length, 1);
    this.axisGlyphs = new InstancePool(this.world, flat(), this.axisGlyphMat, { aIcon: 1, aColor: 4 }, 8, 11);
    this.axisArrows = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ transparent: true, opacity: 0.8, depthWrite: false, side: DoubleSide }));
    this.axisArrows.renderOrder = 11;
    this.axisArrows.frustumCulled = false;
    this.world.add(this.axisArrows);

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
      const oldA = this.axisGlyphMat.uniforms.uAtlas!.value as { dispose(): void };
      this.axisGlyphMat.uniforms.uAtlas!.value = axisAtlas();
      oldA.dispose();
      this.decalKey = ""; // repaint the numbers in the display font
      this.dirty = true;
    });

    this.scene.add(this.world);
    this.bgScene.add(this.scenery.group);
    this.applyPalette();
    this.orientBillboards();
  }

  // ------------------------------------------------------------ camera controls

  /**
   * Orbit, pan and zoom with pointer events on `el` (the canvas on top that takes
   * the clicks): left drag rotates about the orbit target (the field's centre
   * until panned), right or shift drag pans along the floor, the wheel zooms
   * towards the pointer. A click without a drag still reaches the page's click
   * handler (see RendererSwitch.wasDrag).
   */
  attachControls(el: HTMLElement): void {
    this.controls?.dispose();
    const c = new OrbitControls(this.camera, el);
    c.enableDamping = false; // draws on demand: one render per change
    c.screenSpacePanning = false; // pan along the floor, the target stays on it
    c.zoomToCursor = true;
    c.rotateSpeed = 0.6; // a canvas-height drag turns ~216 degrees
    c.minPolarAngle = 0.01; // just short of straight down
    c.maxPolarAngle = ((90 - MIN_ELEVATION_DEG) * Math.PI) / 180;
    c.minZoom = 0.5;
    c.maxZoom = 8;
    c.addEventListener("change", () => this.viewMoved());
    this.controls = c;
    this.resetView();
  }

  /** Off while the 2D view is shown (the shared click canvas must not orbit an invisible camera). */
  set controlsEnabled(v: boolean) {
    if (this.controls) this.controls.enabled = v;
  }

  /** Back to the default framing: the home angle, centred, unzoomed. */
  resetView(): void {
    this.placeHomeCamera();
    this.controls?.update();
    this.viewMoved();
  }

  /** True when the camera is away from the default framing. */
  get viewChanged(): boolean {
    const cam = this.camera;
    const t = this.controls?.target;
    const b = this.home.back;
    const D = this.camDist;
    const off = Math.hypot(cam.position.x - b[0] * D, cam.position.y - b[1] * D, cam.position.z - b[2] * D);
    return Math.abs(cam.zoom - 1) > 1e-6 || (!!t && t.length() > 1e-6) || off > 1e-6 * D;
  }

  /** Where the camera is: its direction from the orbit target (unit), the target and the zoom. */
  cameraPose(): CameraPose {
    const cam = this.camera;
    const t = this.controls?.target ?? new Vector3();
    const dir = cam.position.clone().sub(t).normalize();
    return { dir: [dir.x, dir.y, dir.z], target: [t.x, t.y, t.z], zoom: cam.zoom };
  }

  /**
   * Turn the camera about the vertical axis through the field's centre, `yaw`
   * radians from the home angle, and zoom it by `zoom` (demo mode's slow sway;
   * the frustum stays the home fit, so a little zoom-out keeps the corners in).
   * With `from` and `blend` < 1, the camera goes part of the way from that pose
   * to the swayed one (easing back after the player moved the view). The
   * controls' orbit target follows, so a drag starts from what is shown.
   */
  setYaw(yaw: number, zoom = 1, from: CameraPose | null = null, blend = 1): void {
    const b = this.home.back;
    const D = this.camDist;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    let dir: V3 = [b[0] * c + b[2] * s, b[1], b[2] * c - b[0] * s];
    let target: V3 = [0, 0, 0];
    let z = zoom;
    if (from && blend < 1) {
      const k = Math.max(0, blend);
      const mixed = dir.map((v, i) => from.dir[i]! + (v - from.dir[i]!) * k) as V3;
      const n = Math.hypot(...mixed) || 1;
      dir = mixed.map((v) => v / n) as V3;
      target = from.target.map((v) => v * (1 - k)) as V3;
      z = from.zoom + (zoom - from.zoom) * k;
    }
    const cam = this.camera;
    cam.position.set(target[0] + dir[0] * D, target[1] + dir[1] * D, target[2] + dir[2] * D);
    cam.zoom = z;
    cam.lookAt(target[0], target[1], target[2]);
    cam.updateProjectionMatrix();
    this.controls?.target.set(target[0], target[1], target[2]);
    this.viewMoved();
  }

  private placeHomeCamera(): void {
    const s = this.tl.cur;
    const span = s ? Math.max(s.width, s.height) : 16;
    this.camDist = 200 + span * 20;
    const b = this.home.back;
    const cam = this.camera;
    cam.position.set(b[0] * this.camDist, b[1] * this.camDist, b[2] * this.camDist);
    cam.zoom = 1;
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    this.controls?.target.set(0, 0, 0);
  }

  private viewMoved(): void {
    this.viewDirty = true;
    this.dirty = true;
    this.onViewChange?.();
  }

  /** Turn the halo discs and animal stickers to face the camera (rewrites four vertices each when the view turned). */
  private orientBillboards(): void {
    const b = this.basis;
    const key = [...b.right, ...b.up].map((v) => v.toFixed(5)).join();
    if (key === this.billboardKey) return;
    this.billboardKey = key;
    const turn = (lift: number) => (g: BufferGeometry) => {
      const pos = g.getAttribute("position") as BufferAttribute;
      for (let i = 0; i < 4; i++) {
        // PlaneGeometry(1, 1) vertex order: top-left, top-right, bottom-left, bottom-right
        const x = (i % 2) - 0.5;
        const y = 0.5 - Math.floor(i / 2) + lift;
        pos.setXYZ(i, b.right[0] * x + b.up[0] * y, b.right[1] * x + b.up[1] * y, b.right[2] * x + b.up[2] * y);
      }
      pos.needsUpdate = true;
      g.computeBoundingSphere();
    };
    this.halos.editGeometry(turn(0));
    this.toppers.editGeometry(turn(0.5)); // standing on their bottom edge
    this.cards.editGeometry(turn(0.5));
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

  /** Floor scenery for the loaded level (LevelFile.decals; empty for none). */
  setDecals(decals: readonly Decal[]): void {
    this.decals = [...decals];
    this.dirty = true;
  }

  /** (Re)paint the decal texture when the decals or the field size changed. */
  private syncDecals(s: WorldSnapshot): void {
    const key = this.decals.length ? `${s.width}x${s.height}|${JSON.stringify(this.decals)}` : "";
    if (key === this.decalKey) return;
    this.decalKey = key;
    (this.decalMat.uniforms.uMap!.value as Texture).dispose();
    const t = key ? decalTexture(this.decals, s.width, s.height) : null;
    this.decalMat.uniforms.uMap!.value = t ?? new Texture();
    this.decalMesh.visible = !!t;
    this.decalMesh.scale.set(s.width, 1, s.height);
    this.decalMesh.position.set(0, 0.002, 0);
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
    this.scenery.setPalette(p);
    setVec(this.solvedMat.uniforms.uColor!, p.solved);
    setVec(this.decalMat.uniforms.uColor!, p.axis);
    this.decalMat.uniforms.uAlpha!.value = 0.5;
    setVec(this.rangeMat.uniforms.uColor!, p.commRange);
    (this.links.material as LineBasicMaterial).color.setRGB(...rgb01(p.link));
    (this.axisArrows.material as MeshBasicMaterial).color.setRGB(...rgb01(p.axis));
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
    if (this.viewDirty) this.readCamera(); // moved since the last frame
    const hit = rayPlaneY(screenRay(px, py, this.target, this.basis, this.frustum), 0);
    return hit ? worldToCell(hit[0], hit[2], s.width, s.height) : null;
  }

  /** The drone under a canvas-relative CSS position: the nearest body the ray hits, else the drone in the cell under it. */
  droneAt(px: number, py: number): number | null {
    const s = this.tl.cur;
    if (!s) return null;
    if (this.viewDirty) this.readCamera();
    const id = pickDrone(screenRay(px, py, this.target, this.basis, this.frustum), this.picks);
    if (id !== null) return id;
    const c = this.cellAt(px, py);
    return c ? (s.drones.find((d) => !d.lost && d.x === c.x && d.y === c.y)?.id ?? null) : null;
  }

  /** CSS px (canvas-relative) of a drone's drawn top-face centre, for tests and tools. */
  droneScreenPos(id: number): { px: number; py: number } | null {
    const d = this.picks.find((q) => q.id === id);
    if (!d) return null;
    const p = new Vector3(d.X, d.hover + DRONE_SIZE, d.Z).project(this.camera);
    return { px: ((p.x + 1) / 2) * this.size.w, py: ((1 - p.y) / 2) * this.size.h };
  }

  /** The origin label and the arrows as last laid, projected to canvas-relative CSS px; null before the first frame. Read by tests. */
  get drawnAxes(): DrawnAxes | null {
    const a = this.axes;
    if (!a) return null;
    this.camera.updateMatrixWorld();
    const at = (X: number, Z: number) => {
      const p = new Vector3(X, 0, Z).project(this.camera);
      return { px: ((p.x + 1) / 2) * this.size.w, py: ((1 - p.y) / 2) * this.size.h };
    };
    const o = a.origin;
    const c = at(o.X, o.Z);
    const r = at(o.X + a.right[0] * o.hw, o.Z + a.right[1] * o.hw);
    const u = at(o.X + a.up[0] * o.hh, o.Z + a.up[1] * o.hh);
    const { origin, xTip, yTip } = a.arrows;
    return {
      origin: { ...c, w: 2 * Math.hypot(r.px - c.px, r.py - c.py), h: 2 * Math.hypot(u.px - c.px, u.py - c.py) },
      arrows: { start: at(origin[0], origin[1]), x: at(xTip[0], xTip[1]), y: at(yTip[0], yTip[1]) },
    };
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
    const animating = this.tl.gliding(now) || crashT !== null || (solvedT !== null && solvedT < 4500) || this.tl.fading(now) || this.forceContinuous;
    if (!resized && !fresh && !this.dirty && !animating && !this.wasAnimating) return;
    this.wasAnimating = animating;
    this.dirty = false;
    const t0 = performance.now();

    if (s) {
      const fieldKey = `${s.width}x${s.height}`;
      if (fieldKey !== this.fieldKey) {
        this.fieldKey = fieldKey;
        this.resetView(); // another field: back to the default framing
      }
      if (fresh || resized) this.fitView(s);
      const viewed = fresh || resized || this.viewDirty;
      if (viewed) this.layoutWorld(s);
      if (fresh) this.lastVersion = this.tl.version;
      if (viewed) this.buildStatic(s); // tile animals depend on the zoom
      this.syncDecals(s);
      this.buildDrones(s, now, crashT);
      this.solved.visible = solvedT !== null;
      if (solvedT !== null) this.solvedMat.uniforms.uAlpha!.value = Math.min(1, solvedT / 450) * (0.85 + 0.15 * Math.sin(solvedT / 260));
      this.rimGlowMat.uniforms.uStrength!.value = this.palette.glow ? 1 : 0;
      const { w, h } = this.size;
      this.scenery.fireworks(solvedT, (px, py) => screenRay(px, py, this.target, this.basis, this.frustum), w, h, this.frustum.k);
    }
    this.scenery.tick(this.lastFrame ? Math.min(50, Math.max(0, now - this.lastFrame)) : 0);
    this.lastFrame = now;
    this.world.visible = !!s;
    this.bgScene.visible = !!s;
    this.gl.clear();
    if (s) {
      // the fairground in its own depth range, then the field over it
      const cam = this.camera;
      const [near, far] = [cam.near, cam.far];
      const p = cam.position;
      const r = this.scenery.depthRange([p.x, p.y, p.z], this.basis.forward);
      cam.near = r.near;
      cam.far = r.far;
      cam.updateProjectionMatrix();
      this.gl.render(this.bgScene, cam);
      cam.near = near;
      cam.far = far;
      cam.updateProjectionMatrix();
      this.gl.clearDepth();
    }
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
    return true;
  }

  /**
   * Fit the default view to the field: the base frustum the player's zoom scales.
   * Always fitted at the home angle around the origin, so a reset gives the same framing.
   */
  private fitView(s: WorldSnapshot): void {
    const { w: W, h: H } = this.size;
    const fw = s.width;
    const fh = s.height;
    const reserve = frameHeadroom(H);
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
    const vp = { width: W, height: H, insets: { top: this._insets.top + reserve, bottom: this._insets.bottom }, margin: 14 };
    let f = fitFrustum(pts, [0, 0, 0], this.home, vp);
    // ... and the arrows and origin label beside it, whose size is in screen px: refit until it settles (twice is plenty).
    for (let i = 0; i < 2 && this.showAxes; i++) {
      const a = axisLayout3d(fw, fh, Math.max(RIM, 4 / f.k), f.k, this.home);
      f = fitFrustum([...pts, ...a.extent.map(([x, z]): V3 => [x, 0, z])], [0, 0, 0], this.home, vp);
    }
    const cam = this.camera;
    cam.left = f.left;
    cam.right = f.right;
    cam.top = f.top;
    cam.bottom = f.bottom;
    cam.updateProjectionMatrix();
    this.scenery.build(fw / 2 + Math.max(RIM, 4 / f.k), fh / 2 + Math.max(RIM, 4 / f.k), f.k);
    if (this.controls) {
      this.controls.maxZoom = Math.max(3, 110 / f.k); // up to ~110 px cells
      this.controls.maxTargetRadius = Math.hypot(fw, fh) / 2; // the field can't be panned away
    }
    this.viewDirty = true;
  }

  /** Read the live camera's axes, orbit target and frustum back (what picking uses). */
  private readCamera(): void {
    const cam = this.camera;
    cam.updateMatrixWorld();
    this.basis = basisFromMatrix(cam.matrixWorld.elements);
    const T = this.controls?.target;
    this.target = T ? [T.x, T.y, T.z] : [0, 0, 0];
    const p = cam.position;
    const c = { position: [p.x, p.y, p.z] as V3, left: cam.left, right: cam.right, top: cam.top, bottom: cam.bottom, zoom: cam.zoom };
    this.frustum = frustumFromCamera(c, this.basis, this.target, this.size.w);
  }

  /** Read the live camera back; place the clip planes, the fairground, slab and rim for it. */
  private layoutWorld(s: WorldSnapshot): void {
    this.viewDirty = false;
    const { w: W, h: H } = this.size;
    const fw = s.width;
    const fh = s.height;
    const cam = this.camera;
    this.readCamera();
    const b = this.basis;
    const f = this.frustum;
    this.orientBillboards();

    // The fairground follows the view: its ground lies under the view's four corners.
    const corners: V3[] = [];
    for (const [px, py] of [[0, 0], [W, 0], [W, H], [0, H]] as const) {
      const hit = rayPlaneY(screenRay(px, py, this.target, b, f), GROUND_Y);
      corners.push(hit ?? [this.target[0], GROUND_Y, this.target[2]]);
    }
    this.scenery.layout(b, corners);

    // Clip planes: tight around the field (with room for drones, crash cells off the map, halos and the rim glow).
    let dMin = Infinity;
    let dMax = -Infinity;
    const depth = (x: number, y: number, z: number) => {
      const d = (x - cam.position.x) * b.forward[0] + (y - cam.position.y) * b.forward[1] + (z - cam.position.z) * b.forward[2];
      dMin = Math.min(dMin, d);
      dMax = Math.max(dMax, d);
    };
    const axes = axisLayout3d(fw, fh, Math.max(RIM, 4 / f.k), f.k, b);
    for (const [x, z] of axes.extent) depth(x, 0, z);
    const halo = 120 / f.k; // the rim glow fades over ~120 px whatever the map size
    const ex = fw / 2 + Math.max(4, halo);
    const ez = fh / 2 + Math.max(4, halo);
    for (const x of [-ex, ex]) for (const z of [-ez, ez]) for (const y of [GROUND_Y - 0.1, DRONE_TOP + 2]) depth(x, y, z);
    cam.near = Math.max(0.01, dMin - 2);
    cam.far = dMax + 2;
    cam.updateProjectionMatrix();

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
    this.rimGlowMat.uniforms.uFall!.value = f.k / 22;
    this.rimGlow.scale.set(fw + 2 * halo, 1, fh + 2 * halo);
    this.rimGlow.position.y = GROUND_Y + 0.01;
    this.rimGlowMat.uniforms.uHalf!.value = [fw / 2 + rw, fh / 2 + rw];
    const sw = Math.min(fw * 0.62, fh * 2.2);
    this.solved.scale.set(sw, 1, sw / 4);
    this.solved.position.set(0, 0.004, 0);
    this.layAxes(axes);
    const lod = f.k >= 16 ? "rounded" : "plain";
    this.bodies.setGeometry(this.bodyGeom[lod]);
    this.obstacles.setGeometry(this.blockGeom[lod]);
  }

  /** The axis glyphs ("(0, 0)" and the x / y letters, turned to read upright from the camera) and the arrows, from a fresh layout. */
  private layAxes(a: AxisLayout3D): void {
    this.axisArrows.visible = this.showAxes;
    this.axisGlyphs.mesh.visible = this.showAxes;
    if (!this.showAxes) {
      this.axes = null;
      return;
    }
    this.axes = a;
    const [rx, rz] = a.right;
    const [ux, uz] = a.up;
    this.axisGlyphs.editGeometry((g) => {
      const pos = g.getAttribute("position") as BufferAttribute;
      for (let i = 0; i < 4; i++) {
        // PlaneGeometry(1, 1) vertex order: top-left, top-right, bottom-left, bottom-right
        const x = ((i % 2) - 0.5) * GLYPH_ASPECT;
        const y = 0.5 - Math.floor(i / 2);
        pos.setXYZ(i, rx * x + ux * y, 0, rz * x + uz * y);
      }
      pos.needsUpdate = true;
      g.computeBoundingSphere();
    });
    const P = this.axisGlyphs;
    const c = rgb01(this.palette.axis);
    P.begin();
    for (const gl of a.glyphs) {
      const i = P.add();
      P.setTS(i, gl.X, 0.01, gl.Z, a.size, a.size, a.size);
      P.set("aIcon", i, gl.glyph);
      P.set("aColor", i, ...c, gl.alpha);
    }
    P.end();

    // arrows: a shaft and a head along +X and along -Z (grid +y), and a dot at the origin, as floor triangles
    const { origin: [ox, oz], xTip, yTip, width: w, head: h } = a.arrows;
    const y = 0.008;
    const v: number[] = [];
    const quad = (x0: number, z0: number, x1: number, z1: number) => v.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z0, x1, y, z1, x0, y, z1);
    quad(ox - w / 2, oz - w / 2, xTip[0] - h, oz + w / 2);
    quad(ox - w / 2, yTip[1] + h, ox + w / 2, oz + w / 2);
    v.push(xTip[0], y, oz, xTip[0] - h, y, oz - h * 0.55, xTip[0] - h, y, oz + h * 0.55);
    v.push(ox, y, yTip[1], ox - h * 0.55, y, yTip[1] + h, ox + h * 0.55, y, yTip[1] + h);
    const d = w * 1.6;
    v.push(ox - d, y, oz, ox, y, oz - d, ox + d, y, oz, ox - d, y, oz, ox + d, y, oz, ox, y, oz + d);
    this.axisArrows.geometry.setAttribute("position", new BufferAttribute(new Float32Array(v), 3));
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
    const neutral = rgb01(p.labelOnDark); // colourless target cells
    (s.goal.targets ?? []).forEach((c, i) => tile(c.x, c.y, c.color ? [c.color[0] / 255, c.color[1] / 255, c.color[2] / 255] : neutral, held.has(i) ? 1 : 0));
    for (const c of s.crash ?? []) for (const q of c.cells) tile(q.x, q.y, rgb01(p.crash), 0.8, 0.04);
    // stations (fixtures): a solid glowing tile; the home of a shelf that is away: a dashed one
    const st = s.stations ?? [];
    for (let k = 0; k < st.length; k += 2) tile(st[k]!, st[k + 1]!, rgb01(p.station), 1, 0.06);
    for (const sh of s.shelves ?? []) if (sh.carriedBy !== null || sh.x !== sh.hx || sh.y !== sh.hy) tile(sh.hx, sh.hy, rgb01(p.shelfCarried), 0, 0.1);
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

    const pp = this.pallets;
    pp.begin();
    const pc = rgb01(p.pallet);
    const cells = s.pallets ?? [];
    for (let k = 0; k < cells.length; k += 2) {
      const { X, Z } = cellToWorld(cells[k]!, cells[k + 1]!, s.width, s.height);
      const i = pp.add();
      pp.setTS(i, X, 0, Z, 1, 1, 1);
      pp.set("aColor", i, ...pc);
      pp.set("aInfo", i, 0, 0);
    }
    pp.end();
  }

  /** Shelves: resting ones stand on the floor over their cell; a carried one rides on its
   *  drone, lifted off the floor and lit up, so the two read differently. */
  private buildRacks(s: WorldSnapshot, where: Map<number, { X: number; Z: number; hover: number }>): void {
    const K = this.racks;
    K.begin();
    const rest = rgb01(this.palette.shelf);
    const carried = rgb01(this.palette.shelfCarried);
    for (const sh of s.shelves ?? []) {
      let X: number, Z: number, lift = 0;
      if (sh.carriedBy !== null) {
        const q = where.get(sh.carriedBy);
        if (!q) continue;
        ({ X, Z } = q);
        lift = RACK_LIFT;
      } else ({ X, Z } = cellToWorld(sh.x, sh.y, s.width, s.height));
      const i = K.add();
      K.setTS(i, X, lift, Z, 1, 1, 1);
      K.set("aColor", i, ...(sh.carriedBy !== null ? carried : rest));
      K.set("aInfo", i, 0, 0);
    }
    K.end();
  }

  /** Animals are drawn when the level assigns cells or has few drones, and cells are big enough to read them. */
  private animalsOn(s: WorldSnapshot): boolean {
    if (this.frustum.k < 14 && this.animals !== "on") return false;
    return showAnimals(!!s.goal.targets?.some((c) => c.drone !== undefined), this.animals);
  }

  /** Toppers on drones, place cards (and a crash-coloured ring when the wrong drone is there) on occupied assigned tiles. */
  private buildAnimals(s: WorldSnapshot, where: Map<number, { X: number; Z: number; hover: number }>): void {
    const T = this.toppers;
    const C = this.cards;
    T.begin();
    C.begin();
    if (this.animalsOn(s)) {
      const top = s.chassis === "ground" ? DRONE_SIZE * GROUND_BODY : DRONE_SIZE;
      for (const d of s.drones) {
        const q = where.get(d.id);
        if (!q) continue; // lost: vanished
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
    // Ground robots (Act 2) drive on four wheels: a squatter body, no rotors, no hover.
    const ground = s.chassis === "ground";
    const showRotors = k >= 12 && !ground;
    const bodyH = ground ? GROUND_BODY : 1;
    const tread = rgb01(p.tread);
    const lifter = rgb01(p.lifter);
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
    const W = this.wheels;
    for (const pool of [B, R, Hh, P, S, W]) pool.begin();
    const picks: PickDrone[] = [];
    const where = new Map<number, { X: number; Z: number; hover: number }>();
    for (const d of s.drones) {
      if (d.lost) continue; // the level took it out: it has vanished (lostFx draws its last moment)
      const q = this.tl.pos(d, now);
      const { X, Z } = cellToWorld(q.x, q.y, s.width, s.height);
      const isCrashed = crashed?.has(d.id) ?? false;
      // fried drones, and drones that haven't booted yet, rest on the field, powered down
      const up = d.alive && !d.booting;
      const hover = ground ? GROUND_HOVER : up ? DRONE_HOVER : 0.01;
      where.set(d.id, { X, Z, hover });
      picks.push({ id: d.id, X, Z, hover });
      const lit = d.alive && d.led[0] + d.led[1] + d.led[2] >= 30;
      let c: [number, number, number];
      if (isCrashed) c = mix(lit ? led01(d) : body, crash, 0.55 + 0.45 * pulse);
      else if (!up) c = dead;
      else c = lit ? led01(d) : ground ? lifter : body;
      const i = B.add();
      B.setTS(i, X, hover + (DRONE_SIZE * bodyH) / 2, Z, 1, bodyH, 1);
      B.set("aColor", i, ...c);
      B.set("aInfo", i, d.id, 1);
      if (ground) {
        const w = W.add();
        W.setTS(w, X, 0, Z, 1, 1, 1);
        W.set("aColor", w, ...(up ? tread : mix(tread, dead, 0.5)));
        W.set("aInfo", w, 0, 0);
      }
      if (showRotors) {
        const r = R.add();
        R.setTS(r, X, hover + DRONE_SIZE / 2, Z, 1, 1, 1);
        R.set("aColor", r, ...(up ? rotor : dead), up ? 0.7 : 0.35);
      }
      const sh = S.add();
      S.setTS(sh, X, 0.006, Z, 0.95, 1, 0.95);
      S.set("aColor", sh, ...shadow, up ? 0.7 : 0.45);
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
    // Drones just lost: the body shrinks and fades into the field in its last colour.
    for (const f of this.tl.lostFx) {
      const a = (now - f.start) / LOST_FX_MS;
      if (a < 0 || a >= 1) continue;
      const { X, Z } = cellToWorld(f.at.x, f.at.y, s.width, s.height);
      const k1 = 1 - 0.75 * a;
      const lit = f.led[0] + f.led[1] + f.led[2] >= 30;
      const c: [number, number, number] = lit ? [f.led[0] / 255, f.led[1] / 255, f.led[2] / 255] : body;
      const i = B.add();
      B.setTS(i, X, DRONE_HOVER * (1 - 0.5 * a) + (DRONE_SIZE * k1) / 2, Z, k1, k1, k1);
      B.set("aColor", i, ...mix(c, dead, a));
      B.set("aInfo", i, f.id, 0);
    }
    for (const pool of [B, R, Hh, P, S, W]) pool.end();
    this.buildRacks(s, where);
    this.picks = picks;
    this.buildRange(s, now);
    this.buildAnimals(s, where);
    this.buildMarkers(s, where, now, crashT);
    this.buildLinks(s, where);
  }

  /** The selected (live) drone's comm range square, following its glide. */
  private buildRange(s: WorldSnapshot, now: number): void {
    const d = this._selected === null ? undefined : s.drones.find((q) => q.id === this._selected);
    const q = d?.alive ? this.tl.pos(d, now) : null;
    const r = q ? commRangeRect(q.x, q.y, s.commRange, s.width, s.height) : null;
    this.drawnCommRange = r;
    this.range.visible = !!r;
    if (!r) return;
    const w = r.x1 - r.x0 + 1;
    const h = r.y1 - r.y0 + 1;
    const { X, Z } = cellToWorld((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, s.width, s.height);
    this.range.position.set(X, 0.002, Z);
    this.range.scale.set(w, 1, h);
    this.rangeMat.uniforms.uSize!.value = [w, h];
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
    // A drone the level just took out: a ring of small sparks flying off where it was.
    const sp = rgb01(p.spark);
    for (const f of this.tl.lostFx) {
      const a = (now - f.start) / LOST_FX_MS;
      if (a < 0 || a >= 1) continue;
      const { X, Z } = cellToWorld(f.at.x, f.at.y, s.width, s.height);
      const y = DRONE_HOVER + DRONE_SIZE / 2;
      ring(X, y, Z, 0.6 + a * 1.6, sp, 0.8 * (1 - a), 0.1);
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2 + 0.5;
        const r = 0.3 + a * 0.9;
        ring(X + Math.cos(ang) * r, y, Z + Math.sin(ang) * r, 0.16 * (1 - a) + 0.04, sp, 1 - a, 1);
      }
    }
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
    this.controls?.dispose();
    this.controls = null;
    this.gl.dispose();
  }
}

function led01(d: DroneSnapshot): [number, number, number] {
  return [d.led[0] / 255, d.led[1] / 255, d.led[2] / 255];
}

function mix(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
