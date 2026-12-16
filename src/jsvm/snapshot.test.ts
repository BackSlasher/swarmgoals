// snapshot()/restore() on a drone VM: full state as plain data; restoring and
// continuing gives exactly what a straight run gives, wherever the snapshot
// was taken (between ticks, paused mid-statement, suspended on budget).

import { describe, expect, it } from "vitest";
import type { StepResult, VMLimits } from "../engine/vm";
import { makeVM, testHost, type TestHost } from "./testutil";
import { JsRuntime, type JsDroneVM } from "./vm";

/** Something with most kinds of state: closures and boxes, cycles, shared sub-objects,
 *  method values, natives, the random generator, frozen plan-like data, -0, NaN, undefined. */
const SCRIPT = `
let t = 0;
const seen = {};
let history = [];
const shared = { n: 0 };
const pair = [shared, shared];
const self = { name: "loop" };
self.me = self;
const fns = [];
let acc = undefined;
const push = [].push;
const floor = Math.floor;
function counter() { let c = 0; return () => ++c; }
const tick = counter();
function work(k) {
  let s = 0;
  for (let i = 0; i < k * 50; i++) s += floor(random() * 10) * (i % 3 === 0 ? -0 : 1);
  return s;
}
function step() {
  t++;
  const c = tick();
  shared.n += c;
  const key = "k" + (t % 4);
  seen[key] = (seen[key] ?? 0) + 1;
  history.push([t, work(t % 5 + 1), shared.n]);
  if (history.length > 6) history = history.slice(-6);
  fns.push((n) => n + t);
  if (fns.length > 3) fns.shift();
  acc = acc === undefined ? NaN : t;
  const ns = neighbors();
  const { x, y } = pos();
  log(JSON.stringify([t, c, x, y, ns.length, history.at(-1), Object.keys(seen), pair[0] === pair[1], self.me === self, fns.map((f) => f(1)), String(acc)]));
}
`;

function run(vm: JsDroneVM, ticks: number): StepResult[] {
  const out: StepResult[] = [];
  for (let i = 0; i < ticks; i++) {
    let r = vm.step();
    while (r.status === "paused") r = vm.step();
    out.push(r);
  }
  return out;
}

function fresh(limits: Partial<VMLimits> = {}, src = SCRIPT): { vm: JsDroneVM; host: TestHost } {
  const host = testHost({ neighbors: () => [{ id: 1, dx: 1, dy: 0, dist: 1, data: Object.freeze({ v: 1 }) }] });
  const { vm, load } = makeVM(src, limits, host, 42);
  expect(load.ok, load.error?.message).toBe(true);
  return { vm, host };
}

describe("snapshot and restore", () => {
  it("restoring then continuing matches a straight run", () => {
    const a = fresh();
    run(a.vm, 25);
    const straight = a.host.logs.slice();
    const globals = a.vm.inspectGlobals();
    const mem = a.vm.memoryUsed();

    const b = fresh();
    run(b.vm, 10);
    const snap = b.vm.snapshot();
    run(b.vm, 7); // go on, then come back
    b.vm.restore(snap);
    b.host.logs.length = 10;
    run(b.vm, 15);
    expect(b.host.logs).toEqual(straight);
    expect(b.vm.inspectGlobals()).toEqual(globals);
    expect(b.vm.memoryUsed()).toBe(mem);
  });

  it("is plain data: it survives structuredClone and restores into another VM (not JSON: NaN, -0, undefined)", () => {
    const a = fresh();
    run(a.vm, 12);
    const snap = a.vm.snapshot();
    run(a.vm, 8);
    const want = a.host.logs.slice(12);

    for (const copy of [structuredClone(snap)]) {
      const b = fresh();
      b.vm.restore(copy);
      run(b.vm, 8);
      expect(b.host.logs).toEqual(want);
    }
    expect(snap.byteLength).toBeGreaterThan(0);
  });

  it("restores a step() paused at a breakpoint mid-function, and one suspended on budget", () => {
    const loopSrc = `
      let total = 0;
      function inner(n) {
        let s = 0;
        for (let i = 0; i < n; i++) {
          s += i * 2;
        }
        return s;
      }
      function step() {
        total += [1, 2, 3].map((k) => inner(k * 40)).reduce((a, b) => a + b, 0);
        log(String(total));
      }`;
    // breakpoint inside the callback's callee, two frames below step() and under a prelude frame
    const a = fresh({}, loopSrc);
    a.vm.setBreakpoints([6]);
    let r = a.vm.step();
    for (let i = 0; i < 30; i++) r = a.vm.step();
    expect(r.status).toBe("paused");
    const snap = a.vm.snapshot();
    a.vm.setBreakpoints([]);
    run(a.vm, 3);
    const want = a.host.logs.slice();
    a.vm.restore(snap);
    expect(a.vm.getCallStack()[0]).toMatchObject({ name: "inner", line: 6 });
    a.vm.setBreakpoints([]);
    a.host.logs.length = 0;
    run(a.vm, 3);
    expect(a.host.logs).toEqual(want);

    // yield mode: suspended mid-step with a small budget
    const limits = { instructionBudget: 300, budgetMode: "yield" as const };
    const straight = fresh(limits, loopSrc);
    const statuses = Array.from({ length: 40 }, () => straight.vm.step().status);
    expect(statuses[5]).toBe("suspended");
    const y = fresh(limits, loopSrc);
    for (let i = 0; i < 6; i++) y.vm.step();
    const snapY = y.vm.snapshot();
    const logsAt6 = y.host.logs.length;
    for (let i = 0; i < 9; i++) y.vm.step();
    y.vm.restore(snapY);
    y.host.logs.length = logsAt6;
    const rest = Array.from({ length: 34 }, () => y.vm.step().status);
    expect(rest).toEqual(statuses.slice(6));
    expect(y.host.logs).toEqual(straight.host.logs);
  });

  it("frozen host data is kept by reference, not copied into each snapshot", () => {
    const plan = { rows: Array.from({ length: 200 }, (_, i) => ({ x: i, y: i * 2, label: `row ${i}` })) };
    const rt = new JsRuntime();
    const vm = rt.createDroneVM({ drone: 0, seed: 1, limits: { instructionBudget: 1e6, budgetMode: "abort", memoryCap: 1 << 20 }, host: testHost() }) as JsDroneVM;
    vm.loadPlan(plan);
    expect(vm.load("const p = plan(); const first = p.rows[0]; function step() {}", "drone").ok).toBe(true);
    const snap = vm.snapshot();
    const heap = snap.heap as { t: string }[];
    expect(heap.filter((e) => e.t === "x").length).toBeGreaterThanOrEqual(1); // references to the shared frozen data
    expect(heap.length).toBeLessThan(20); // not 200 copied rows
  });

  it("the runtime snapshots every drone and refuses a different set of VMs", () => {
    const rt = new JsRuntime();
    const mk = (i: number) => {
      const vm = rt.createDroneVM({ drone: i, seed: i + 1, limits: { instructionBudget: 1e6, budgetMode: "abort", memoryCap: 1 << 20 }, host: testHost() }) as JsDroneVM;
      expect(vm.load("let n = 0; function step() { n += random(); }", "drone").ok).toBe(true);
      return vm;
    };
    const vms = [mk(0), mk(1)];
    for (const vm of vms) run(vm, 3);
    const snap = rt.snapshot();
    const before = vms.map((vm) => vm.inspectGlobals());
    for (const vm of vms) run(vm, 3);
    rt.restore(snap);
    expect(vms.map((vm) => vm.inspectGlobals())).toEqual(before);
    mk(2);
    expect(() => rt.restore(snap)).toThrow(/created or disposed/);
  });
});
