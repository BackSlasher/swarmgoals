// TypeScript side of the Lua VM layer: implements LuaRuntime / DroneVM from
// ./types on top of the wasm module built by native/build.sh.
//
// One wasm module instance (one LuaRuntime) hosts all drones. Each drone is a
// separate lua_State in that module's heap. Host-API calls from Lua arrive
// synchronously through the module's single import (swarmHostCall) and are
// dispatched to the drone's HostBridge.

import createLuaModule, { type LuaWasmModule } from "./generated/lua.mjs";
import {
  HostError,
  type DroneVM,
  type DroneVMOptions,
  type HostBridge,
  type LoadLuaRuntime,
  type LoadResult,
  type LuaErrorInfo,
  type LuaRuntime,
  type LuaValue,
  type LocalVar,
  type RuntimeSnapshot,
  type StackFrame,
  type StepMode,
  type StepResult,
} from "./types";

export * from "./types";

// ---------------------------------------------------------------------------
// Shared constants (must match native/swarm_lua.c)

const R_OK = 0,
  R_SUSPENDED = 1,
  R_BUDGET = 2,
  R_PAUSED = 3,
  R_ERROR = 4,
  R_MEMORY = 5,
  R_DEAD = 6;

const STEP_MODES: Record<StepMode, number> = { none: 0, into: 1, over: 2, out: 3 };
const PAUSE_BREAKPOINT = 2;
/** Breakpoints can be set on lines 1 .. BP_MAX_LINE - 1 (native/swarm_lua.c). */
export const BP_MAX_LINE = 8192;

const HOST_OK = 0,
  HOST_ERROR = 1,
  HOST_INTERNAL = 2;

const OP_ID = 0,
  OP_POS = 1,
  OP_MOVE = 2,
  OP_STOP = 3,
  OP_NEIGHBORS = 4,
  OP_BROADCAST = 5,
  OP_LIGHT = 6,
  OP_STATUS = 7,
  OP_LOG = 8;

const OP_NAMES = ["id", "pos", "move", "stop", "neighbors", "broadcast", "light", "status", "log"];

const T_NIL = 0,
  T_FALSE = 1,
  T_TRUE = 2,
  T_INT = 3,
  T_FLOAT = 4,
  T_STRING = 5,
  T_ARRAY = 6,
  T_OBJECT = 7;

/** Host values deeper than this are rejected before they reach Lua. */
const HOST_MAX_DEPTH = 32;

// ---------------------------------------------------------------------------
// Engine-error marking: a non-HostError exception thrown by a HostBridge
// method is an engine bug. It is reported as a StepResult "error" (its message
// contains "internal engine error"), cannot be caught by the script's pcall,
// and can be recognised with isEngineError() / engineErrorCause().

const engineErrors = new WeakMap<LuaErrorInfo, unknown>();

/** True if this error was caused by a non-HostError exception in the HostBridge. */
export function isEngineError(error: LuaErrorInfo): boolean {
  return engineErrors.has(error);
}

/** The original JS exception behind an engine error, if any. */
export function engineErrorCause(error: LuaErrorInfo): unknown {
  return engineErrors.get(error);
}

// ---------------------------------------------------------------------------
// Value encoding (see the "Value encoding" comment in native/swarm_lua.c)

const utf8Decoder = new TextDecoder("utf-8");
const utf8Encoder = new TextEncoder();

class Encoder {
  buf = new Uint8Array(4096);
  view = new DataView(this.buf.buffer);
  len = 0;

  reset(): void {
    this.len = 0;
  }

  private ensure(n: number): void {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number): void {
    this.ensure(1);
    this.buf[this.len++] = v;
  }

  u32(v: number): void {
    this.ensure(4);
    this.view.setUint32(this.len, v, true);
    this.len += 4;
  }

  f64(v: number): void {
    this.ensure(8);
    this.view.setFloat64(this.len, v, true);
    this.len += 8;
  }

  string(s: string): void {
    // worst case 3 bytes per UTF-16 unit
    this.ensure(5 + s.length * 3);
    this.buf[this.len] = T_STRING;
    const { written } = utf8Encoder.encodeInto(s, this.buf.subarray(this.len + 5));
    this.view.setUint32(this.len + 1, written, true);
    this.len += 5 + written;
  }

  number(v: number): void {
    if (Number.isInteger(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER) this.u8(T_INT);
    else this.u8(T_FLOAT);
    this.f64(v);
  }

  value(v: LuaValue | undefined, depth: number): void {
    if (depth > HOST_MAX_DEPTH) throw new Error("host value nested too deeply");
    if (v === null || v === undefined) this.u8(T_NIL);
    else if (v === true) this.u8(T_TRUE);
    else if (v === false) this.u8(T_FALSE);
    else if (typeof v === "number") this.number(v);
    else if (typeof v === "string") this.string(v);
    else if (Array.isArray(v)) {
      this.u8(T_ARRAY);
      this.u32(v.length);
      for (const item of v) this.value(item, depth + 1);
    } else if (typeof v === "object") {
      const keys = Object.keys(v);
      this.u8(T_OBJECT);
      this.u32(keys.length);
      for (const k of keys) {
        this.string(k);
        this.value(v[k], depth + 1);
      }
    } else {
      throw new Error(`cannot pass a ${typeof v} value to Lua`);
    }
  }
}

class Decoder {
  private view!: DataView;
  private bytes!: Uint8Array;
  private pos = 0;

  reset(bytes: Uint8Array): void {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = 0;
  }

  u8(): number {
    return this.view.getUint8(this.pos++);
  }

  u32(): number {
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }

  f64(): number {
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  rawString(): string {
    const n = this.u32();
    const s = utf8Decoder.decode(this.bytes.subarray(this.pos, this.pos + n));
    this.pos += n;
    return s;
  }

  value(): LuaValue {
    const tag = this.u8();
    switch (tag) {
      case T_NIL:
        return null;
      case T_FALSE:
        return false;
      case T_TRUE:
        return true;
      case T_INT:
      case T_FLOAT:
        return this.f64();
      case T_STRING:
        return this.rawString();
      case T_ARRAY: {
        const n = this.u32();
        const out: LuaValue[] = [];
        for (let i = 0; i < n; i++) out.push(this.value());
        return out;
      }
      case T_OBJECT: {
        const n = this.u32();
        const out: { [key: string]: LuaValue } = {};
        for (let i = 0; i < n; i++) {
          const k = this.value();
          out[String(k)] = this.value();
        }
        return out;
      }
      default:
        throw new Error(`malformed value from Lua (tag ${tag})`);
    }
  }

  args(): LuaValue[] {
    const n = this.u8();
    const out: LuaValue[] = [];
    for (let i = 0; i < n; i++) out.push(this.value());
    return out;
  }
}

// ---------------------------------------------------------------------------

function toInt(v: number, what: string): number {
  if (!Number.isFinite(v)) throw new Error(`HostBridge.${what} returned a non-finite number`);
  return Math.trunc(v);
}

interface WasmSnapshot extends RuntimeSnapshot {
  bytes: Uint8Array;
  handles: string;
  nextHandle: number;
}

class Runtime implements LuaRuntime {
  readonly mod: LuaWasmModule;
  private readonly drones = new Map<number, Drone>();
  private nextHandle = 1;
  private readonly enc = new Encoder();
  private readonly dec = new Decoder();
  private resultPtr: number;

  constructor(mod: LuaWasmModule) {
    this.mod = mod;
    this.resultPtr = mod._swarm_result();
  }

  createDroneVM(opts: DroneVMOptions): DroneVM {
    const handle = this.nextHandle++;
    const { limits } = opts;
    const ptr = this.mod._swarm_new(
      handle,
      Math.max(0, Math.floor(limits.memoryCap)),
      opts.seed >>> 0,
      Math.max(1, Math.min(1_000_000_000, Math.floor(limits.instructionBudget))),
      limits.budgetMode === "yield" ? 1 : 0,
    );
    if (ptr === 0) throw new Error("LuaRuntime: out of host memory creating a drone");
    const drone = new Drone(this, handle, ptr, opts.drone, opts.host);
    this.drones.set(handle, drone);
    return drone;
  }

  forget(handle: number): void {
    this.drones.delete(handle);
  }

  /** Copy linear memory up to the program break: every drone's Lua state, the
   *  allocator's state and the glue's buffers. */
  snapshot(): RuntimeSnapshot {
    const end = this.mod._swarm_heap_end();
    const snap: WasmSnapshot = { byteLength: end, bytes: this.mod.HEAPU8.slice(0, end), handles: [...this.drones.keys()].join(","), nextHandle: this.nextHandle };
    return snap;
  }

  restore(snapshot: RuntimeSnapshot): void {
    const s = snapshot as WasmSnapshot;
    if (!(s.bytes instanceof Uint8Array)) throw new Error("LuaRuntime.restore: not a snapshot of this runtime");
    if (s.handles !== [...this.drones.keys()].join(",") || s.nextHandle !== this.nextHandle) {
      throw new Error("LuaRuntime.restore: drones were created or disposed since the snapshot");
    }
    // Memory never shrinks, so the snapshot always fits. Bytes past its end are
    // beyond the restored program break: unused until the allocator reuses them.
    this.mod.HEAPU8.set(s.bytes, 0);
  }

  /** Read the Result record written by the last swarm_* call. */
  result(): { status: number; instructions: number; line: number | null; message: string; traceback: string; engine: boolean; depth: number; reason: number } {
    const heap = this.mod.HEAPU8;
    const i32 = new Int32Array(heap.buffer, this.resultPtr, 10);
    const status = i32[0]!;
    const instructions = i32[1]!;
    const line = i32[2]!;
    const msgPtr = i32[3]!,
      msgLen = i32[4]!;
    const tbPtr = i32[5]!,
      tbLen = i32[6]!;
    const engine = i32[7]! !== 0;
    return {
      status,
      instructions,
      line: line > 0 ? line : null,
      message: msgLen > 0 ? utf8Decoder.decode(heap.subarray(msgPtr, msgPtr + msgLen)) : "",
      traceback: tbLen > 0 ? utf8Decoder.decode(heap.subarray(tbPtr, tbPtr + tbLen)) : "",
      engine,
      depth: i32[8]!,
      reason: i32[9]!,
    };
  }

  decodeInspect(): { [name: string]: LuaValue } {
    const ptr = this.mod._swarm_inspect_ptr();
    const len = this.mod._swarm_inspect_len();
    if (len === 0) return {};
    this.dec.reset(this.mod.HEAPU8.slice(ptr, ptr + len));
    const v = this.dec.value();
    return v !== null && typeof v === "object" && !Array.isArray(v) ? v : {};
  }

  /** The single wasm import: dispatch a host-API call. Never throws. */
  readonly hostCall = (handle: number, op: number, argsPtr: number, argsLen: number, line: number): number => {
    const drone = this.drones.get(handle);
    try {
      if (!drone) throw new Error(`no drone with handle ${handle}`);
      drone.callSite(line, op);
      this.dec.reset(this.mod.HEAPU8.subarray(argsPtr, argsPtr + argsLen));
      const args = this.dec.args();
      this.enc.reset();
      drone.dispatch(op, args, this.enc);
      this.reply(this.enc.buf, this.enc.len);
      return HOST_OK;
    } catch (e) {
      if (e instanceof HostError) {
        this.replyText(e.message);
        return HOST_ERROR;
      }
      if (drone) drone.engineError = e;
      this.replyText(e instanceof Error ? e.message : String(e));
      return HOST_INTERNAL;
    }
  };

  private reply(bytes: Uint8Array, len: number): void {
    if (len === 0) return;
    const ptr = this.mod._swarm_res_reserve(len);
    if (ptr === 0) throw new Error(`host reply too large (${len} bytes)`);
    this.mod.HEAPU8.set(bytes.subarray(0, len), ptr);
  }

  private replyText(text: string): void {
    const bytes = utf8Encoder.encode(text.slice(0, 2000));
    const ptr = this.mod._swarm_res_reserve(bytes.length);
    if (ptr !== 0) this.mod.HEAPU8.set(bytes, ptr);
  }
}

class Drone implements DroneVM {
  engineError: unknown = undefined;
  private disposed = false;

  constructor(
    private readonly rt: Runtime,
    private readonly handle: number,
    private ptr: number,
    private readonly drone: number,
    private readonly host: HostBridge,
  ) {}

  callSite(line: number, op: number): void {
    this.host.callSite?.(this.drone, line > 0 ? line : null, OP_NAMES[op] ?? "?");
  }

  dispatch(op: number, args: LuaValue[], out: Encoder): void {
    const h = this.host;
    const d = this.drone;
    switch (op) {
      case OP_ID:
        out.u8(1);
        out.number(toInt(h.id(d), "id"));
        return;
      case OP_POS: {
        const [x, y] = h.pos(d);
        out.u8(2);
        out.number(toInt(x, "pos"));
        out.number(toInt(y, "pos"));
        return;
      }
      case OP_MOVE:
        h.move(d, args[0] as number, args[1] as number);
        return;
      case OP_STOP:
        h.stop(d);
        return;
      case OP_NEIGHBORS: {
        const ns = h.neighbors(d);
        out.u8(1);
        out.u8(T_ARRAY);
        out.u32(ns.length);
        for (const n of ns) {
          out.u8(T_OBJECT);
          out.u32(5);
          out.string("id");
          out.number(n.id);
          out.string("dx");
          out.number(n.dx);
          out.string("dy");
          out.number(n.dy);
          out.string("dist");
          out.number(n.dist);
          out.string("data");
          out.value(n.data ?? {}, 1);
        }
        return;
      }
      case OP_BROADCAST:
        h.broadcast(d, args[0] as string, args[1] ?? null);
        return;
      case OP_LIGHT:
        h.light(d, args[0] as number, args[1] as number, args[2] as number);
        return;
      case OP_STATUS:
        h.status(d, args[0] as string);
        return;
      case OP_LOG:
        h.log(d, args[0] as string);
        return;
      default:
        throw new Error(`unknown host op ${op}`);
    }
  }

  load(source: string, chunkName: string): LoadResult {
    if (this.disposed) return { ok: false, error: { message: "drone VM was disposed", line: null } };
    const mod = this.rt.mod;
    const src = utf8Encoder.encode(source);
    const name = utf8Encoder.encode(chunkName + "\0");
    const srcPtr = mod._malloc(src.length + 1);
    const namePtr = mod._malloc(name.length);
    if (srcPtr === 0 || namePtr === 0) throw new Error("LuaRuntime: out of host memory");
    mod.HEAPU8.set(src, srcPtr);
    mod.HEAPU8.set(name, namePtr);
    this.engineError = undefined;
    let status: number;
    try {
      status = mod._swarm_load(this.ptr, srcPtr, src.length, namePtr);
    } finally {
      mod._free(srcPtr);
      mod._free(namePtr);
    }
    if (status === R_OK) return { ok: true };
    const r = this.rt.result();
    if (status === R_DEAD) return { ok: false, error: { message: "drone VM is dead (memory cap exceeded)", line: null } };
    return { ok: false, error: this.errorInfo(r, chunkName) };
  }

  step(): StepResult {
    if (this.disposed) return { status: "dead" };
    this.engineError = undefined;
    const status = this.rt.mod._swarm_step(this.ptr);
    if (status === R_DEAD) return { status: "dead" };
    const r = this.rt.result();
    switch (status) {
      case R_OK:
        return { status: "ok", instructions: r.instructions };
      case R_SUSPENDED:
        return { status: "suspended", instructions: r.instructions, line: r.line };
      case R_BUDGET:
        return { status: "budget", instructions: r.instructions, line: r.line };
      case R_PAUSED:
        return {
          status: "paused",
          instructions: r.instructions,
          line: r.line ?? 0,
          depth: r.depth,
          reason: r.reason === PAUSE_BREAKPOINT ? "breakpoint" : "step",
        };
      case R_MEMORY:
        return { status: "memory", instructions: r.instructions, error: this.errorInfo(r) };
      case R_ERROR:
      default:
        return { status: "error", instructions: r.instructions, error: this.errorInfo(r) };
    }
  }

  private errorInfo(r: ReturnType<Runtime["result"]>, chunkName?: string): LuaErrorInfo {
    let line = r.line;
    if (line === null && chunkName !== undefined) {
      // syntax errors have no stack: parse "chunk:LINE:" from the message
      const m = /^[^\n]*?:(\d+):/.exec(r.message);
      if (m) line = Number(m[1]);
    }
    const info: LuaErrorInfo = { message: r.message, line };
    if (r.traceback) info.traceback = r.traceback;
    if (r.engine) engineErrors.set(info, this.engineError);
    return info;
  }

  setLinePause(on: boolean): void {
    if (this.disposed) return;
    this.rt.mod._swarm_set_line_pause(this.ptr, on ? 1 : 0);
  }

  setStepMode(mode: StepMode): void {
    if (this.disposed) return;
    this.rt.mod._swarm_set_step(this.ptr, STEP_MODES[mode] ?? 0);
  }

  setBreakpoints(lines: readonly number[]): void {
    if (this.disposed) return;
    const valid = lines.filter((l) => Number.isInteger(l) && l > 0 && l < BP_MAX_LINE);
    const mod = this.rt.mod;
    // Pass the lines through the preallocated reply buffer: no malloc, so the
    // heap layout (and with it any address-dependent Lua behaviour) is the
    // same with and without breakpoints.
    const ptr = valid.length ? mod._swarm_res_reserve(valid.length * 4) : 0;
    if (valid.length && ptr === 0) throw new Error("LuaRuntime: too many breakpoints");
    if (valid.length) new Int32Array(mod.HEAPU8.buffer, ptr, valid.length).set(valid);
    mod._swarm_set_breakpoints(this.ptr, ptr, valid.length);
  }

  private debugInfo(): { frames: StackFrame[]; vars: LocalVar[] } {
    if (this.disposed || !this.rt.mod._swarm_debug_info(this.ptr)) return { frames: [], vars: [] };
    const v = this.rt.decodeInspect() as { frames?: StackFrame[]; vars?: LocalVar[] };
    return { frames: v.frames ?? [], vars: v.vars ?? [] };
  }

  getCallStack(): StackFrame[] {
    return this.debugInfo().frames;
  }

  getLocals(): LocalVar[] {
    return this.debugInfo().vars;
  }

  inspectGlobals(): { [name: string]: LuaValue } {
    if (this.disposed) return {};
    if (!this.rt.mod._swarm_inspect(this.ptr)) return {};
    return this.rt.decodeInspect();
  }

  memoryUsed(): number {
    if (this.disposed) return 0;
    return this.rt.mod._swarm_mem(this.ptr);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rt.mod._swarm_free(this.ptr);
    this.ptr = 0;
    this.rt.forget(this.handle);
  }
}

/** Load the wasm module and return a runtime that hosts any number of drones. */
export const loadLuaRuntime: LoadLuaRuntime = async () => {
  let runtime: Runtime | undefined;
  const mod = await createLuaModule({
    swarmHostCall: (handle, op, argsPtr, argsLen, line) =>
      runtime ? runtime.hostCall(handle, op, argsPtr, argsLen, line) : HOST_INTERNAL,
  });
  runtime = new Runtime(mod);
  return runtime;
};
