// A growable InstancedMesh with typed per-instance attributes. Each frame:
// begin(), add() per instance (writing the matrix and attributes straight into
// the arrays), end(). Grows (by rebuilding the mesh) when it runs out.

import { type BufferGeometry, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, type Material, type Object3D } from "three";

export class InstancePool {
  mesh: InstancedMesh;
  private attrs: Record<string, InstancedBufferAttribute> = {};
  private cap: number;
  count = 0;

  constructor(
    private readonly parent: Object3D,
    private geometry: BufferGeometry,
    private readonly material: Material,
    private readonly spec: Record<string, number>,
    cap = 64,
    private readonly renderOrder = 0,
  ) {
    this.cap = cap;
    this.mesh = this.build(cap);
  }

  private build(cap: number): InstancedMesh {
    const g = this.geometry.clone();
    for (const [name, size] of Object.entries(this.spec)) {
      const a = new InstancedBufferAttribute(new Float32Array(cap * size), size);
      a.setUsage(DynamicDrawUsage);
      g.setAttribute(name, a);
      this.attrs[name] = a;
    }
    const m = new InstancedMesh(g, this.material, cap);
    m.instanceMatrix.setUsage(DynamicDrawUsage);
    m.frustumCulled = false; // instances move; the field is always in view anyway
    m.renderOrder = this.renderOrder;
    m.count = 0;
    this.parent.add(m);
    return m;
  }

  /** Use another geometry for every instance (level of detail). Keeps the instances. */
  setGeometry(g: BufferGeometry): void {
    if (g === this.geometry) return;
    this.geometry = g;
    const old = this.mesh;
    const oldAttrs = this.attrs;
    this.attrs = {};
    this.mesh = this.build(this.cap);
    this.mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    for (const k of Object.keys(oldAttrs)) (this.attrs[k]!.array as Float32Array).set(oldAttrs[k]!.array as Float32Array);
    this.mesh.count = old.count;
    this.parent.remove(old);
    old.geometry.dispose();
  }

  /** Change the shared geometry in place (and the mesh's copy), e.g. to turn billboards to the camera. */
  editGeometry(f: (g: BufferGeometry) => void): void {
    f(this.geometry);
    f(this.mesh.geometry);
  }

  begin(): void {
    this.count = 0;
  }

  /** Reserve the next instance; returns its index. */
  add(): number {
    if (this.count >= this.cap) {
      const old = this.mesh;
      const oldAttrs = this.attrs;
      this.cap *= 2;
      this.attrs = {};
      this.mesh = this.build(this.cap);
      this.mesh.instanceMatrix.array.set(old.instanceMatrix.array);
      for (const k of Object.keys(oldAttrs)) (this.attrs[k]!.array as Float32Array).set(oldAttrs[k]!.array as Float32Array);
      this.parent.remove(old);
      old.geometry.dispose();
    }
    return this.count++;
  }

  /** Translate + scale (no rotation). */
  setTS(i: number, x: number, y: number, z: number, sx: number, sy: number, sz: number): void {
    const m = this.mesh.instanceMatrix.array as Float32Array;
    const o = i * 16;
    m[o] = sx; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
    m[o + 4] = 0; m[o + 5] = sy; m[o + 6] = 0; m[o + 7] = 0;
    m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = sz; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
  }

  set(name: string, i: number, ...v: number[]): void {
    const a = this.attrs[name]!;
    const arr = a.array as Float32Array;
    const o = i * a.itemSize;
    for (let k = 0; k < v.length; k++) arr[o + k] = v[k]!;
  }

  end(): void {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.mesh.instanceMatrix.addUpdateRange(0, this.count * 16);
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const a of Object.values(this.attrs)) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
  }

  dispose(): void {
    this.parent.remove(this.mesh);
    this.mesh.geometry.dispose();
  }
}
