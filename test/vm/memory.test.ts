import { beforeAll, expect, test } from "vitest";
import { loadLuaRuntime, type LuaRuntime } from "../../src/vm/index";
import { makeVM, mockHost } from "./helpers";

let rt: LuaRuntime;
beforeAll(async () => {
  rt = await loadLuaRuntime();
});

const CAP = 512 * 1024;

test("unbounded allocation hits the cap cleanly; the VM is dead afterwards; others keep working", () => {
  const healthy = makeVM(rt, "n = 0 function step() n = n + 1 log(n) end");
  const { vm } = makeVM(
    rt,
    `function step()
      local t = {}
      local i = 0
      while true do
        i = i + 1
        t[i] = "item " .. i .. string.rep("x", 50)
      end
    end`,
    { limits: { memoryCap: CAP, instructionBudget: 100_000_000 } },
  );
  healthy.vm.step();
  const r = vm.step();
  expect(r.status).toBe("memory");
  if (r.status === "memory") {
    expect(r.error.message).toMatch(/not enough memory/);
    expect(r.error.line).toBe(6);
    expect(r.instructions).toBeGreaterThan(0);
  }
  const used = vm.memoryUsed();
  expect(used).toBeLessThanOrEqual(CAP);
  expect(used).toBeGreaterThan(CAP * 0.75);
  expect(vm.step()).toEqual({ status: "dead" });
  expect(vm.step()).toEqual({ status: "dead" });
  expect(vm.inspectGlobals()).toEqual({});
  expect(vm.load("function step() end", "script").ok).toBe(false);

  healthy.vm.step();
  expect(healthy.host.logs).toEqual(["1", "2"]);
  // a new VM in the same runtime is fine too
  const fresh = makeVM(rt, "function step() log('fresh') end");
  expect(fresh.vm.step()).toMatchObject({ status: "ok" });
  vm.dispose();
});

test("one huge allocation is refused (and kills the drone) without allocating it", () => {
  const { vm } = makeVM(rt, "function step()\n  local s = string.rep('x', 100 * 1024 * 1024)\nend", {
    limits: { memoryCap: CAP },
  });
  const r = vm.step();
  expect(r.status).toBe("memory");
  if (r.status === "memory") expect(r.error.line).toBe(2);
  expect(vm.memoryUsed()).toBeLessThan(CAP);
});

test("pcall cannot catch the memory error", () => {
  const { vm, host } = makeVM(
    rt,
    `function step()
      local ok, err = pcall(function()
        local t = {}
        for i = 1, 1e9 do t[i] = {i} end
      end)
      log("survived", ok, err)
      while true do log("still running") end
    end`,
    { limits: { memoryCap: CAP, instructionBudget: 100_000_000 } },
  );
  expect(vm.step().status).toBe("memory");
  expect(host.logs).toEqual([]);
  expect(vm.step()).toEqual({ status: "dead" });
});

test("garbage does not count: a loop creating short-lived tables stays under the cap", () => {
  const { vm } = makeVM(
    rt,
    `function step()
      for i = 1, 20000 do local t = {i, i + 1, tostring(i)} end
    end`,
    { limits: { memoryCap: 256 * 1024, instructionBudget: 10_000_000 } },
  );
  for (let i = 0; i < 3; i++) expect(vm.step()).toMatchObject({ status: "ok" });
});

test("memory cap hit during load", () => {
  const vm = rt.createDroneVM({
    drone: 0,
    seed: 1,
    limits: { instructionBudget: 100_000_000, budgetMode: "abort", memoryCap: CAP },
    host: mockHost(),
  });
  const r = vm.load("big = {} for i = 1, 1e9 do big[i] = i end", "script");
  expect(r.ok).toBe(false);
  expect(r.error?.message).toMatch(/not enough memory/);
  expect(vm.step()).toEqual({ status: "dead" });
});

test("a cap too small for the base state gives a dead VM, not a crash", () => {
  const vm = rt.createDroneVM({
    drone: 0,
    seed: 1,
    limits: { instructionBudget: 1000, budgetMode: "abort", memoryCap: 2000 },
    host: mockHost(),
  });
  expect(vm.load("function step() end", "script").ok).toBe(false);
  expect(vm.step()).toEqual({ status: "dead" });
  vm.dispose();
});

test("dispose frees the state", () => {
  const vms = Array.from({ length: 50 }, () => makeVM(rt, "t = {} for i = 1, 1000 do t[i] = i end function step() end").vm);
  for (const vm of vms) expect(vm.memoryUsed()).toBeGreaterThan(16_000);
  for (const vm of vms) vm.dispose();
  expect(vms[0]!.memoryUsed()).toBe(0);
  expect(vms[0]!.step()).toEqual({ status: "dead" });
});
