import { beforeAll, describe, expect, test } from "vitest";
import { loadLuaRuntime, type LuaRuntime, type StepResult } from "../../src/vm/index";
import { makeVM } from "./helpers";

let rt: LuaRuntime;
beforeAll(async () => {
  rt = await loadLuaRuntime();
});

describe('"abort" mode', () => {
  test("while true do end returns budget; the next tick runs step() again from the start", () => {
    const { vm, host } = makeVM(
      rt,
      `ticks = 0
      function step()
        ticks = ticks + 1
        log("tick", ticks)
        if ticks == 2 then
          while true do end
        end
      end`,
      { limits: { instructionBudget: 5000, budgetMode: "abort" } },
    );
    expect(vm.step()).toMatchObject({ status: "ok" });
    const r = vm.step();
    expect(r).toEqual({ status: "budget", instructions: 5000, line: 6 });
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["tick\t1", "tick\t2", "tick\t3", "tick\t4"]);
  });

  test("the budget is exact to one instruction", () => {
    // step() is one RETURN0 instruction plus the loop body: measure an ok run,
    // then show that a budget one lower fails and the exact budget passes.
    const src = "function step() local s = 0 for i = 1, 100 do s = s + i end end";
    const probe = makeVM(rt, src, { limits: { instructionBudget: 1_000_000 } }).vm.step();
    expect(probe.status).toBe("ok");
    const n = (probe as Extract<StepResult, { status: "ok" }>).instructions;
    expect(makeVM(rt, src, { limits: { instructionBudget: n } }).vm.step()).toEqual({ status: "ok", instructions: n });
    expect(makeVM(rt, src, { limits: { instructionBudget: n - 1 } }).vm.step()).toMatchObject({
      status: "budget",
      instructions: n - 1,
    });
  });

  test("pcall cannot swallow the budget error", () => {
    const { vm, host } = makeVM(
      rt,
      `function step()
        for i = 1, 100 do
          local ok, err = pcall(function() while true do end end)
          log("caught", err)
        end
      end`,
      { limits: { instructionBudget: 2000, budgetMode: "abort" } },
    );
    expect(vm.step()).toMatchObject({ status: "budget", instructions: 2000 });
    expect(host.logs).toEqual([]);
  });

  test("budget overrun inside a C-called Lua function (table.sort comparator) is aborted too", () => {
    const { vm } = makeVM(
      rt,
      `function step()
        local t = {3, 2, 1}
        table.sort(t, function(a, b) while true do end end)
      end`,
      { limits: { instructionBudget: 2000, budgetMode: "abort" } },
    );
    expect(vm.step()).toMatchObject({ status: "budget", instructions: 2000 });
  });
});

describe('"yield" mode', () => {
  test("a loop needing ~3 ticks of budget completes on the third step(), locals survive", () => {
    const { vm, host } = makeVM(
      rt,
      `calls = 0
      function step()
        calls = calls + 1
        local sum = 0
        for i = 1, 1000 do sum = sum + i end
        log("done", sum, calls)
      end`,
      { limits: { instructionBudget: 1000, budgetMode: "yield" } },
    );
    const r1 = vm.step();
    expect(r1).toMatchObject({ status: "suspended", instructions: 1000 });
    expect(host.logs).toEqual([]);
    const r2 = vm.step();
    expect(r2).toMatchObject({ status: "suspended", instructions: 1000 });
    expect(host.logs).toEqual([]);
    const r3 = vm.step();
    expect(r3.status).toBe("ok");
    // `sum` is a local of the suspended step() and `calls` shows step() was entered once
    expect(host.logs).toEqual(["done\t500500\t1"]);
    // total work is the same as an unlimited run
    const total =
      (r1 as { instructions: number }).instructions + (r2 as { instructions: number }).instructions + (r3 as { instructions: number }).instructions;
    const ref = makeVM(
      rt,
      `calls = 0 function step() calls = calls + 1 local sum = 0 for i = 1, 1000 do sum = sum + i end log("done", sum, calls) end`,
      { limits: { instructionBudget: 1_000_000 } },
    ).vm.step();
    expect(total).toBe((ref as { instructions: number }).instructions);
    // and the next step() starts a fresh call
    vm.step();
    vm.step();
    vm.step();
    expect(host.logs).toEqual(["done\t500500\t1", "done\t500500\t2"]);
  });

  test("an infinite loop stays suspended forever without breaking the drone", () => {
    const { vm } = makeVM(rt, "function step() while true do end end", {
      limits: { instructionBudget: 1000, budgetMode: "yield" },
    });
    for (let i = 0; i < 5; i++) expect(vm.step()).toEqual({ status: "suspended", instructions: 1000, line: 1 });
  });

  test("yield inside pcall works (pcall is yieldable in 5.4)", () => {
    const { vm, host } = makeVM(
      rt,
      `function step()
        local ok, v = pcall(function() local s = 0 for i = 1, 2000 do s = s + i end return s end)
        log(ok, v)
      end`,
      { limits: { instructionBudget: 1000, budgetMode: "yield" } },
    );
    let r = vm.step();
    let n = 1;
    while (r.status === "suspended") {
      r = vm.step();
      n++;
    }
    expect(r.status).toBe("ok");
    expect(n).toBeGreaterThan(2);
    expect(host.logs).toEqual(["true\t2001000"]);
  });

  test("out of budget in a non-yieldable C call: overrun allowance, then abort", () => {
    // the comparator is called from C (table.sort) so the hook cannot yield there
    const finite = makeVM(
      rt,
      `function step()
        local t = {}
        for i = 1, 20 do t[i] = 21 - i end
        table.sort(t, function(a, b) for k = 1, 20 do end return a < b end)
        log(t[1], t[20])
      end`,
      { limits: { instructionBudget: 3000, budgetMode: "yield" } },
    );
    const r = finite.vm.step();
    // either it finished inside the overrun allowance, or it was suspended at the
    // first yieldable point after the sort
    if (r.status === "suspended") {
      expect(r.instructions).toBeGreaterThan(3000);
      expect(finite.vm.step()).toMatchObject({ status: "ok" });
    } else {
      expect(r.status).toBe("ok");
    }
    expect(finite.host.logs).toEqual(["1\t20"]);

    const infinite = makeVM(
      rt,
      `function step()
        table.sort({3, 2, 1}, function(a, b) while true do end end)
      end`,
      { limits: { instructionBudget: 3000, budgetMode: "yield" } },
    );
    const r2 = infinite.vm.step();
    expect(r2.status).toBe("budget");
    if (r2.status === "budget") expect(r2.instructions).toBeGreaterThanOrEqual(6000);
    expect(infinite.vm.step().status).toBe("budget");
  });
});
