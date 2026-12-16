// Lua (wasm) vs the drone JS subset interpreter on the same workloads, shared
// by the node runner (bench/jsvm-compare.run.ts) and the browser runner
// (bench/browser/). Interleaved A/B then B/A, `repeats` times each.
//
//   (a) crossing-paths: the 1-2 reference solution, full runs to the goal (12 drones)
//   (b) gather-500: gather.lua vs gather.js, 500 drones, 200 ticks after 20 warm-up ticks
//   (c) tight loops on one drone that burn the whole budget (100k) every step:
//       spin (global)  n = n + 1 forever     spin (local)  i = i + 1 forever
//       array sum      a for loop over an 8-element array, forever

import { gatherLevel } from "../src/engine/levels";
import type { LevelConfig } from "../src/engine/types";
import { World } from "../src/engine/world";
import { JsRuntime } from "../src/jsvm/vm";
import { loadLuaRuntime } from "../src/vm/index";
import type { DroneVM, DroneVMOptions, LuaRuntime, StepResult } from "../src/vm/types";

export type Kind = "lua" | "js";
export interface Sources {
  crossingLevel: LevelConfig;
  crossing: Record<Kind, string>;
  gather: Record<Kind, string>;
}
export interface Sample {
  perTick: number;
  load: number[];
  extra?: Record<string, number>;
}
export interface BenchOptions {
  sources: Sources;
  repeats: number;
  only?: string[];
  counts?: boolean;
  /** 1-minute, 5-minute, 15-minute load averages (node only). */
  loadavg?: () => number[];
  log?: (s: string) => void;
}

const LOOPS = {
  spin: { lua: "n = 0\nfunction step()\n  while true do\n    n = n + 1\n  end\nend", js: "let n = 0;\nfunction step() {\n  while (true) {\n    n++;\n  }\n}" },
  spinLocal: { lua: "function step()\n  local i = 0\n  while true do\n    i = i + 1\n  end\nend", js: "function step() {\n  let i = 0;\n  while (true) {\n    i++;\n  }\n}" },
  sum: {
    lua: "n = 0\nlocal t = {1, 2, 3, 4, 5, 6, 7, 8}\nfunction step()\n  local acc = 0\n  while true do\n    for i = 1, #t do\n      acc = acc + t[i] * 2\n    end\n    n = n + 1\n  end\nend",
    js: "let n = 0;\nconst t = [1, 2, 3, 4, 5, 6, 7, 8];\nfunction step() {\n  let acc = 0;\n  while (true) {\n    for (let i = 0; i < t.length; i++) {\n      acc += t[i] * 2;\n    }\n    n++;\n  }\n}",
  },
} as const;

const runtimeFor = async (k: Kind): Promise<LuaRuntime> => (k === "lua" ? loadLuaRuntime() : new JsRuntime());
const gatherCfg = (): LevelConfig => ({ ...gatherLevel(500, { width: 120, height: 90 }), goal: undefined, maxTicks: 1_000_000 });

/** Wraps a runtime to count instructions per step() (counting pass only, not timed). */
function counting(rt: LuaRuntime) {
  const stats = { steps: 0, instructions: 0 };
  const wrapped: LuaRuntime = {
    createDroneVM(opts: DroneVMOptions): DroneVM {
      const vm = rt.createDroneVM(opts);
      return new Proxy(vm, {
        get(target, prop, recv) {
          if (prop === "step")
            return (): StepResult => {
              const r = target.step();
              if ("instructions" in r) {
                stats.steps++;
                stats.instructions += r.instructions;
              }
              return r;
            };
          const v = Reflect.get(target, prop, recv) as unknown;
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
    },
  };
  return { wrapped, stats };
}

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export async function runBench(o: BenchOptions): Promise<{ results: Record<string, Record<Kind, Sample[]>>; counts: Record<string, Record<Kind, number>>; table: string }> {
  const la = o.loadavg ?? (() => []);
  const { sources: S } = o;

  async function crossing(k: Kind): Promise<Sample> {
    const rt = await runtimeFor(k);
    let ticks = 0,
      ms = 0;
    const load = la();
    for (let r = 0; r < 22; r++) {
      const w = new World({ level: S.crossingLevel, seed: 1, runtime: rt, source: S.crossing[k] });
      const t0 = performance.now();
      const out = w.run(10_000);
      const t1 = performance.now();
      if (out?.kind !== "goal") throw new Error(`${k} crossing: ${JSON.stringify(out)}`);
      if (r >= 2) {
        ticks += w.tick;
        ms += t1 - t0;
      }
      w.dispose();
    }
    return { perTick: ms / ticks, load: [...load, ...la()] };
  }

  async function gather(k: Kind): Promise<Sample> {
    const rt = await runtimeFor(k);
    const w = new World({ level: gatherCfg(), seed: 1, runtime: rt, source: S.gather[k] });
    if (w.loadErrors().length) throw new Error(JSON.stringify(w.loadErrors()[0]));
    w.run(20);
    const load = la();
    const t0 = performance.now();
    const out = w.run(200);
    const ms = performance.now() - t0;
    if (out) throw new Error(`${k} gather ended: ${JSON.stringify(out).slice(0, 300)}`);
    w.dispose();
    return { perTick: ms / 200, load: [...load, ...la()] };
  }

  async function loop(k: Kind, which: keyof typeof LOOPS): Promise<Sample> {
    const rt = await runtimeFor(k);
    const host = { id: () => 1, pos: () => [0, 0] as [number, number], move() {}, stop() {}, neighbors: () => [], broadcast() {}, light() {}, status() {}, log() {} };
    const vm = rt.createDroneVM({ drone: 0, seed: 1, limits: { instructionBudget: 100_000, budgetMode: "abort", memoryCap: 1 << 20 }, host });
    const l = vm.load(LOOPS[which][k], "bench");
    if (!l.ok) throw new Error(l.error?.message);
    for (let i = 0; i < 20; i++) vm.step();
    const STEPS = 300;
    const load = la();
    const n0 = Number(vm.inspectGlobals().n ?? 0);
    let instr = 0;
    const t0 = performance.now();
    for (let i = 0; i < STEPS; i++) {
      const r = vm.step();
      if (r.status !== "budget") throw new Error(`${k} ${which}: ${JSON.stringify(r)}`);
      instr += r.instructions;
    }
    const ms = performance.now() - t0;
    const iters = Number(vm.inspectGlobals().n ?? 0) - n0;
    vm.dispose();
    const extra: Record<string, number> = { MinstrPerSec: instr / ms / 1000 };
    if (iters) {
      extra.MitersPerSec = iters / ms / 1000;
      extra.instrPerIter = instr / iters;
    }
    return { perTick: ms / STEPS, load: [...load, ...la()], extra };
  }

  const workloads: [string, (k: Kind) => Promise<Sample>][] = [
    ["crossing-paths (1-2, 12 drones)", crossing],
    ["gather-500", gather],
    ["loop: spin, global counter", (k) => loop(k, "spin")],
    ["loop: spin, local counter", (k) => loop(k, "spinLocal")],
    ["loop: array sum", (k) => loop(k, "sum")],
  ];
  const chosen = workloads.filter(([name]) => !o.only || o.only.some((x) => name.includes(x)));
  const results: Record<string, Record<Kind, Sample[]>> = {};
  for (let rep = 0; rep < o.repeats; rep++) {
    const order: Kind[] = rep % 2 === 0 ? ["lua", "js"] : ["js", "lua"];
    for (const [name, fn] of chosen)
      for (const k of order) {
        const s = await fn(k);
        ((results[name] ??= { lua: [], js: [] })[k]).push(s);
        o.log?.(`rep ${rep + 1} ${name} ${k}: ${s.perTick.toFixed(4)} ms/tick`);
      }
  }

  const counts: Record<string, Record<Kind, number>> = {};
  if (o.counts !== false) {
    for (const [name, mk, src, ticks] of [
      ["crossing-paths", () => S.crossingLevel, S.crossing, 10_000],
      ["gather-500 (ticks 1-220)", gatherCfg, S.gather, 220],
    ] as const) {
      counts[name] = { lua: 0, js: 0 };
      for (const k of ["lua", "js"] as Kind[]) {
        const c = counting(await runtimeFor(k));
        const w = new World({ level: mk(), seed: 1, runtime: c.wrapped, source: src[k] });
        w.run(ticks);
        counts[name]![k] = c.stats.instructions / c.stats.steps;
        w.dispose();
      }
    }
  }

  const rows = ["| workload | VM | ms/tick median | min-max | load avg 1m (min-max) | extra (medians) |", "|---|---|---|---|---|---|"];
  for (const [name, r] of Object.entries(results)) {
    for (const k of ["lua", "js"] as Kind[]) {
      const s = r[k];
      const per = s.map((x) => x.perTick);
      const loads = s.flatMap((x) => (x.load.length ? [x.load[0]!, x.load[3]!] : []));
      const ex = s[0]!.extra ? Object.keys(s[0]!.extra).map((key) => `${key} ${median(s.map((x) => x.extra![key]!)).toFixed(key === "instrPerIter" ? 2 : 1)}`).join(", ") : "";
      const fmt = (v: number) => (v < 1 ? v.toFixed(4) : v.toFixed(2));
      rows.push(`| ${name} | ${k} | ${fmt(median(per))} | ${fmt(Math.min(...per))}-${fmt(Math.max(...per))} | ${loads.length ? `${Math.min(...loads).toFixed(2)}-${Math.max(...loads).toFixed(2)}` : "n/a"} | ${ex} |`);
    }
  }
  if (Object.keys(counts).length) {
    rows.push("", "Instructions per drone step, same logic:");
    for (const [name, c] of Object.entries(counts)) rows.push(`- ${name}: Lua ${c.lua.toFixed(1)}, JS ${c.js.toFixed(1)} (JS/Lua ${(c.js / c.lua).toFixed(2)})`);
  }
  return { results, counts, table: rows.join("\n") };
}
