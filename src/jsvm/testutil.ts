// Shared helpers for the jsvm tests and the differential fuzzer: run the same
// drone script in our VM and in V8 (node:vm, a fresh context with the same
// builtins stubbed), and compare what they print.

import { runInNewContext } from "node:vm";
import type { HostBridge, DroneValue, Neighbor, StepResult, VMLimits } from "../engine/vm";
import type { SenseEntry } from "../engine/types";
import { CompileError, compileProgram } from "./compile";
import { STRICT_API, STRICT_SETUP, strictTransform } from "./strictv8";
import { Fn } from "./values";
import { JsDroneVM, JsRuntime } from "./vm";

export const LIMITS: VMLimits = { instructionBudget: 10_000_000, budgetMode: "abort", memoryCap: 1 << 22 };

export interface TestHost extends HostBridge {
  logs: string[];
  moves: [number, number][];
  broadcasts: [string, DroneValue][];
  neighborList: Neighbor[];
  senseList: SenseEntry[];
  position: [number, number];
}

/** A host with fixed answers (id() is 100 + drone). */
export function testHost(overrides: Partial<HostBridge> = {}): TestHost {
  const h: TestHost = {
    logs: [],
    moves: [],
    broadcasts: [],
    neighborList: [],
    senseList: [],
    position: [3, 4],
    id: (drone) => 100 + drone,
    pos: () => h.position,
    move: (_d, dx, dy) => void h.moves.push([dx, dy]),
    stop: () => {},
    neighbors: () => h.neighborList,
    sense: () => h.senseList,
    route: () => ({ steps: [], explored: 0 }),
    lift: () => {},
    drop: () => {},
    carrying: () => null,
    broadcast: (_d, key, value) => void h.broadcasts.push([key, value]),
    light: () => {},
    status: () => {},
    log: (_d, text) => void h.logs.push(text),
    ...overrides,
  };
  return h;
}

export function makeVM(source: string, limits: Partial<VMLimits> = {}, host: HostBridge = testHost(), seed = 1, plan?: DroneValue) {
  const rt = new JsRuntime();
  const vm = rt.createDroneVM({ drone: 0, seed, limits: { ...LIMITS, ...limits }, host }) as JsDroneVM;
  if (plan !== undefined) vm.loadPlan(plan);
  const load = vm.load(source, "drone");
  return { vm, rt, host, load };
}

/** The drone API data the fuzzer's programs see; strictv8.ts's STRICT_API gives V8 the same. */
export const FUZZ_PLAN: DroneValue = [{ x: 1, y: 2 }, { x: 5, y: 0, r: 255 }];
export function fuzzHost(): TestHost {
  const h = testHost();
  h.neighborList = [
    { id: 1, dx: 1, dy: 0, dist: 1, data: Object.freeze({ n: 2, lead: 0 }) },
    { id: 5, dx: -2, dy: 1, dist: 2, data: Object.freeze({}) },
  ];
  return h;
}

/** A canonical text for a value from either engine: -0, NaN, undefined and functions survive, cycles don't loop. */
export function canon(v: unknown, seen: unknown[] = []): string {
  if (v === undefined) return "undefined";
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (v === null || typeof v === "boolean") return String(v);
  if (typeof v === "function" || v instanceof Fn) return "function";
  if (seen.includes(v)) return "<cycle>";
  seen.push(v);
  try {
    if (Array.isArray(v)) return `[${v.map((x) => canon(x, seen)).join(",")}]`;
    return `{${Object.keys(v as object)
      .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k], seen)}`)
      .join(",")}}`;
  } finally {
    seen.pop();
  }
}

export interface Outcome {
  /** canon() of every out(v), in order. */
  out: string[];
  /** null if the program finished; else the JS error class (ours: RuntimeErr kind, or "Compile"/"Budget"/"Memory"). */
  error: string | null;
  message?: string;
}

const PRELUDE = "const __out = [];\nfunction out(v) { __out.push(v); }\n";

/** Run `body` (top-level code calling out(v)) in our VM. `api`: the drone API answers with fuzzHost() and FUZZ_PLAN. */
export function runOurs(body: string, limits: Partial<VMLimits> = {}, api = false): Outcome {
  const src = `${PRELUDE}${body}\nfunction step() {}`;
  let vm: JsDroneVM;
  try {
    compileProgram(src);
  } catch (e) {
    if (e instanceof CompileError) return { out: [], error: "Compile", message: `${e.line}:${e.column}: ${e.message}` };
    throw e;
  }
  const r = api ? makeVM(src, limits, fuzzHost(), 1, FUZZ_PLAN) : makeVM(src, limits);
  vm = r.vm;
  const outs = (vm.globalValue("__out") as unknown[] | undefined) ?? [];
  const out = outs.map((x) => canon(x));
  if (r.load.ok) return { out, error: null };
  const msg = r.load.error!.message;
  const kind = /used up the whole instruction budget/.test(msg) ? "Budget" : vm.lastErrorKind ?? "Unknown";
  return { out, error: kind, message: msg };
}

/** Run `body` in V8 under the strict rules (strictv8.ts: missing reads, short calls, results never
 *  returned and undefined in operators throw), in a fresh node:vm context in strict mode. `api`: the
 *  drone API stubs matching runOurs(..., api). A program the transform can't parse is a SyntaxError. */
export function runV8(body: string, opts: { api?: boolean } = {}): Outcome {
  let code: string;
  try {
    code = strictTransform(body);
  } catch (e) {
    return { out: [], error: "SyntaxError", message: e instanceof Error ? e.message : String(e) };
  }
  return runV8Raw(`${STRICT_SETUP}\n${opts.api ? STRICT_API : ""}\n${code}`);
}

/** Run `body` in plain V8 (a fresh node:vm context, strict mode), with `extra` globals stubbed. */
export function runV8Raw(body: string, extra: Record<string, unknown> = {}): Outcome {
  const outs: unknown[] = [];
  const sandbox: Record<string, unknown> = { __sink: outs, ...extra };
  try {
    runInNewContext(`"use strict";\nfunction out(v) { __sink.push(v); }\n${body}`, sandbox, { timeout: 2000 });
    return { out: outs.map((x) => canon(x)), error: null };
  } catch (e) {
    const name = e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "Error";
    return { out: outs.map((x) => canon(x)), error: name, message: e instanceof Error ? e.message : String(e) };
  }
}

export function compileError(src: string): CompileError {
  try {
    compileProgram(src);
  } catch (e) {
    if (e instanceof CompileError) return e;
    throw e;
  }
  throw new Error(`expected a compile error for: ${src}`);
}

/** The error message of the first step(). */
export function stepError(src: string, limits: Partial<VMLimits> = {}): string {
  const { vm, load } = makeVM(src, limits);
  if (!load.ok) throw new Error(`load failed: ${load.error?.message}`);
  const r = vm.step();
  if (r.status !== "error") throw new Error(`expected an error, got ${r.status}`);
  return r.error.message;
}

export function stepUntilDone(vm: { step(): StepResult }, max = 100_000): StepResult[] {
  const out: StepResult[] = [];
  for (let i = 0; i < max; i++) {
    const r = vm.step();
    out.push(r);
    if (r.status !== "paused" && r.status !== "suspended") return out;
  }
  throw new Error("did not finish");
}
