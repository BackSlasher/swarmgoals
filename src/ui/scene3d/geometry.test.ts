// The 3D view's pure maths: grid <-> world mapping (y forward is -Z, never up),
// the camera fit, and hit-testing rays, checked against Three's own projection.

import { OrthographicCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  basisFromMatrix,
  cameraBasis,
  cellToWorld,
  DRONE_HOVER,
  DRONE_SIZE,
  DRONE_TOP,
  fitFrustum,
  frustumFromCamera,
  pickDrone,
  project,
  rayBox,
  rayPlaneY,
  screenRay,
  type V3,
  worldToCell,
} from "./geometry";

const W = 16;
const H = 10;

describe("cell <-> world", () => {
  it("centres the field on the origin, x right, y forward (-Z)", () => {
    expect(cellToWorld(0, 0, W, H)).toEqual({ X: -7.5, Z: 4.5 });
    expect(cellToWorld(15, 9, W, H)).toEqual({ X: 7.5, Z: -4.5 });
    const a = cellToWorld(3, 2, W, H);
    const b = cellToWorld(3, 3, W, H);
    expect(b.Z).toBeLessThan(a.Z); // forward goes away from the camera
    expect(b.X).toBe(a.X);
  });

  it("worldToCell inverts cellToWorld, and is null off the field", () => {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const { X, Z } = cellToWorld(x, y, W, H);
        expect(worldToCell(X + 0.3, Z - 0.3, W, H)).toEqual({ x, y });
      }
    expect(worldToCell(-8.1, 0, W, H)).toBeNull();
    expect(worldToCell(0, 5.1, W, H)).toBeNull();
  });
});

/** A Three camera set up exactly as SceneRenderer does. */
function threeCamera(f: ReturnType<typeof fitFrustum>, b = cameraBasis()): OrthographicCamera {
  const D = 200;
  const cam = new OrthographicCamera(f.left, f.right, f.top, f.bottom, 0.1, 1000);
  cam.up.set(0, 1, 0);
  cam.position.set(b.back[0] * D, b.back[1] * D, b.back[2] * D);
  cam.lookAt(0, 0, 0);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}

const corners = (): V3[] => {
  const pts: V3[] = [];
  for (const x of [-W / 2, W / 2]) for (const z of [-H / 2, H / 2]) pts.push([x, 0, z], [x, DRONE_TOP, z]);
  return pts;
};

describe("camera", () => {
  const b = cameraBasis();
  const vp = { width: 1000, height: 800, insets: { top: 100, bottom: 60 }, margin: 10 };
  const f = fitFrustum(corners(), [0, 0, 0], b, vp);

  it("has an orthonormal basis matching Three's lookAt", () => {
    const cam = threeCamera(f);
    const right = new Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const up = new Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    expect(right.x).toBeCloseTo(b.right[0], 6);
    expect(right.z).toBeCloseTo(b.right[2], 6);
    expect(up.y).toBeCloseTo(b.up[1], 6);
    expect(up.z).toBeCloseTo(b.up[2], 6);
  });

  it("shows grid x going right (and slightly up) and grid y going up the screen", () => {
    const o = project([0, 0, 0], [0, 0, 0], b, f);
    const px = project([1, 0, 0], [0, 0, 0], b, f);
    const py = project([0, 0, -1], [0, 0, 0], b, f); // one cell forward
    expect(px.px).toBeGreaterThan(o.px);
    expect(Math.abs(px.py - o.py)).toBeLessThan(px.px - o.px); // mostly sideways
    expect(py.py).toBeLessThan(o.py); // forward is up on screen
  });

  it("fits every point inside the band between the insets, touching it on one axis", () => {
    const ps = corners().map((p) => project(p, [0, 0, 0], b, f));
    const xs = ps.map((p) => p.px);
    const ys = ps.map((p) => p.py);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(vp.margin - 1e-6);
    expect(Math.max(...xs)).toBeLessThanOrEqual(vp.width - vp.margin + 1e-6);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(vp.insets.top + vp.margin - 1e-6);
    expect(Math.max(...ys)).toBeLessThanOrEqual(vp.height - vp.insets.bottom - vp.margin + 1e-6);
    const touchesX = Math.abs(Math.max(...xs) - Math.min(...xs) - (vp.width - 2 * vp.margin)) < 1e-6;
    const touchesY = Math.abs(Math.max(...ys) - Math.min(...ys) - (vp.height - vp.insets.top - vp.insets.bottom - 2 * vp.margin)) < 1e-6;
    expect(touchesX || touchesY).toBe(true);
    // centred horizontally
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(vp.width / 2, 6);
  });

  it("keeps the frustum aspect equal to the viewport's (square pixels)", () => {
    expect((f.right - f.left) / (f.top - f.bottom)).toBeCloseTo(vp.width / vp.height, 9);
    expect((f.right - f.left) * f.k).toBeCloseTo(vp.width, 6);
  });

  it("projects like Three's camera", () => {
    const cam = threeCamera(f);
    for (const p of [[1, 0, 2], [-7, 0.5, 4], [6, DRONE_TOP, -3]] as V3[]) {
      const ours = project(p, [0, 0, 0], b, f);
      const t = new Vector3(...p).project(cam);
      expect(ours.px).toBeCloseTo(((t.x + 1) / 2) * vp.width, 6);
      expect(ours.py).toBeCloseTo(((1 - t.y) / 2) * vp.height, 6);
    }
  });
});

describe("orbited camera (read back from Three)", () => {
  const vp = { width: 1000, height: 800, insets: { top: 100, bottom: 60 }, margin: 10 };
  const f = fitFrustum(corners(), [0, 0, 0], cameraBasis(), vp);
  // Orbited to another yaw and elevation, panned along the floor, zoomed, and shifted off-axis
  // (zoom-to-cursor moves the camera sideways relative to its target).
  const views = [
    { yaw: 20, elev: 55, target: [0, 0, 0] as V3, zoom: 1, shift: [0, 0] as [number, number] },
    { yaw: 135, elev: 30, target: [3, 0, -2] as V3, zoom: 2.5, shift: [0, 0] as [number, number] },
    { yaw: -70, elev: 89, target: [-4, 0, 1] as V3, zoom: 0.6, shift: [1.5, -0.7] as [number, number] },
  ];
  for (const v of views) {
    it(`projects and casts rays like Three at yaw ${v.yaw}, elevation ${v.elev}, zoom ${v.zoom}`, () => {
      const hb = cameraBasis(v.yaw, v.elev);
      const D = 300;
      const cam = new OrthographicCamera(f.left, f.right, f.top, f.bottom, 0.1, 1000);
      cam.up.set(0, 1, 0);
      cam.position.set(v.target[0] + hb.back[0] * D, v.target[1] + hb.back[1] * D, v.target[2] + hb.back[2] * D);
      cam.lookAt(...v.target);
      cam.position.addScaledVector(new Vector3(...hb.right), v.shift[0]).addScaledVector(new Vector3(...hb.up), v.shift[1]);
      cam.zoom = v.zoom;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      const b = basisFromMatrix(cam.matrixWorld.elements);
      for (let i = 0; i < 3; i++) expect(b.back[i]).toBeCloseTo(hb.back[i]!, 9);
      const ff = frustumFromCamera({ position: cam.position.toArray(), left: cam.left, right: cam.right, top: cam.top, bottom: cam.bottom, zoom: cam.zoom }, b, v.target, vp.width);
      expect(ff.k).toBeCloseTo(f.k * v.zoom, 9);
      for (const p of [[1, 0, 2], [-7, 0.5, 4], [6, DRONE_TOP, -3]] as V3[]) {
        const ours = project(p, v.target, b, ff);
        const t = new Vector3(...p).project(cam);
        expect(ours.px).toBeCloseTo(((t.x + 1) / 2) * vp.width, 6);
        expect(ours.py).toBeCloseTo(((1 - t.y) / 2) * vp.height, 6);
        if (p[1] === 0) {
          const hit = rayPlaneY(screenRay(ours.px, ours.py, v.target, b, ff), 0)!;
          for (let i = 0; i < 3; i++) expect(hit[i]).toBeCloseTo(p[i]!, 6);
        }
      }
    });
  }
});

describe("hit-testing", () => {
  const b = cameraBasis();
  const vp = { width: 900, height: 700, insets: { top: 0, bottom: 0 }, margin: 0 };
  const f = fitFrustum(corners(), [0, 0, 0], b, vp);

  it("a screen ray through a projected field point lands on that point", () => {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const { X, Z } = cellToWorld(x, y, W, H);
        const s = project([X, 0, Z], [0, 0, 0], b, f);
        const hit = rayPlaneY(screenRay(s.px, s.py, [0, 0, 0], b, f), 0)!;
        expect(hit[0]).toBeCloseTo(X, 6);
        expect(hit[2]).toBeCloseTo(Z, 6);
        expect(worldToCell(hit[0], hit[2], W, H)).toEqual({ x, y });
      }
  });

  it("rayBox finds entry, misses, and handles axis-parallel rays", () => {
    const r = { origin: [0, 5, 0] as V3, dir: [0, -1, 0] as V3 };
    expect(rayBox(r, [-1, 0, -1], [1, 1, 1])).toBeCloseTo(4, 9);
    expect(rayBox(r, [2, 0, 2], [3, 1, 3])).toBeNull();
    expect(rayBox({ origin: [0, 5, 0], dir: [0, 1, 0] }, [-1, 0, -1], [1, 1, 1])).toBeNull(); // behind
  });

  it("picks the drone whose body is under the cursor, the nearer one when two overlap", () => {
    const at = (x: number, y: number, id: number) => ({ id, ...cellToWorld(x, y, W, H), hover: DRONE_HOVER });
    const front = at(5, 4, 1);
    const behind = at(5, 5, 2);
    const drones = [front, behind];
    // the top-face centre of each drone picks it
    for (const d of drones) {
      const s = project([d.X, DRONE_HOVER + DRONE_SIZE, d.Z], [0, 0, 0], b, f);
      expect(pickDrone(screenRay(s.px, s.py, [0, 0, 0], b, f), drones)).toBe(d.id);
    }
    // a point on the front drone's front face that also lies over the cell behind it: the front drone wins
    const s = project([front.X, DRONE_HOVER + DRONE_SIZE * 0.9, front.Z + DRONE_SIZE / 2], [0, 0, 0], b, f);
    expect(pickDrone(screenRay(s.px, s.py, [0, 0, 0], b, f), drones)).toBe(1);
    // empty floor far away: nothing
    const e = project([cellToWorld(0, 9, W, H).X, 0, cellToWorld(0, 9, W, H).Z], [0, 0, 0], b, f);
    expect(pickDrone(screenRay(e.px, e.py, [0, 0, 0], b, f), drones)).toBeNull();
  });

  it("occlusion: a hovering drone never hides the centre of the tile behind it, beside it or diagonally behind", () => {
    const d = { id: 1, ...cellToWorld(5, 5, W, H), hover: DRONE_HOVER };
    for (const [dx, dy] of [[0, 1], [1, 0], [1, 1], [-1, 1]] as const) {
      const { X, Z } = cellToWorld(5 + dx, 5 + dy, W, H);
      const s = project([X, 0, Z], [0, 0, 0], b, f);
      expect(pickDrone(screenRay(s.px, s.py, [0, 0, 0], b, f), [d], 0), `tile (+${dx}, +${dy})`).toBeNull();
    }
    // and leaves most of the tile behind visible: sample a 9x9 grid over it
    const { X, Z } = cellToWorld(5, 6, W, H);
    let hidden = 0;
    for (let i = 0; i < 9; i++)
      for (let j = 0; j < 9; j++) {
        const s = project([X - 0.45 + i * 0.1125, 0, Z - 0.45 + j * 0.1125], [0, 0, 0], b, f);
        if (pickDrone(screenRay(s.px, s.py, [0, 0, 0], b, f), [d], 0) !== null) hidden++;
      }
    expect(hidden / 81).toBeLessThan(0.5);
  });
});
