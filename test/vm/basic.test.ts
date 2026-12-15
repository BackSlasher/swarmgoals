import { beforeAll, describe, expect, test } from "vitest";
import { HostError, isEngineError, engineErrorCause, loadLuaRuntime, type LuaRuntime } from "../../src/vm/index";
import { makeVM, mockHost } from "./helpers";

let rt: LuaRuntime;
beforeAll(async () => {
  rt = await loadLuaRuntime();
});

describe("loading and stepping", () => {
  test("top level runs, init() runs once, step() runs every tick", () => {
    const { vm, host } = makeVM(
      rt,
      `
      log("top")
      count = 0
      function init() log("init") end
      function step() count = count + 1; log("step", count) end
      `,
    );
    expect(host.logs).toEqual(["top", "init"]);
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["top", "init", "step\t1", "step\t2"]);
  });

  test("ok result reports instructions", () => {
    const { vm } = makeVM(rt, "function step() local a = 1 local b = 2 end");
    const r = vm.step();
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.instructions).toBeGreaterThan(0);
  });

  test("syntax error is reported with its line", () => {
    const vm = rt.createDroneVM({
      drone: 0,
      seed: 1,
      limits: { instructionBudget: 1000, budgetMode: "abort", memoryCap: 1 << 20 },
      host: mockHost(),
    });
    const r = vm.load("function step()\n  local x = = 1\nend", "script");
    expect(r.ok).toBe(false);
    expect(r.error?.line).toBe(2);
    expect(r.error?.message).toMatch(/^script:2:/);
  });

  test("runtime error in top level / init fails the load", () => {
    const vm = rt.createDroneVM({
      drone: 0,
      seed: 1,
      limits: { instructionBudget: 1000, budgetMode: "abort", memoryCap: 1 << 20 },
      host: mockHost(),
    });
    const r = vm.load("function init()\n  error('boom')\nend", "script");
    expect(r.ok).toBe(false);
    expect(r.error?.message).toBe("script:2: boom");
    expect(r.error?.line).toBe(2);
  });

  test("an infinite loop at top level is cut off during load", () => {
    const vm = rt.createDroneVM({
      drone: 0,
      seed: 1,
      limits: { instructionBudget: 1000, budgetMode: "yield", memoryCap: 1 << 20 },
      host: mockHost(),
    });
    const r = vm.load("while true do end", "script");
    expect(r.ok).toBe(false);
    expect(r.error?.message).toMatch(/instruction budget exceeded/);
  });

  test("missing step() is an error, not a crash", () => {
    const { vm } = makeVM(rt, "x = 1");
    const r = vm.step();
    expect(r.status).toBe("error");
    if (r.status === "error") expect(r.error.message).toMatch(/step\(\) is not defined/);
  });
});

describe("host API", () => {
  test("id, pos, move, stop, light, status reach the bridge", () => {
    const { vm, host } = makeVM(
      rt,
      `
      function step()
        local x, y = pos()
        log(id(), x, y, math.type(x))
        move(1, 0)
        move(0, -1.0)
        stop()
        light(255, 128, 0.5)
        status("searching")
        status()
      end`,
      { drone: 7 },
    );
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["107\t3\t4\tinteger"]);
    expect(host.moves).toEqual([
      [1, 0],
      [0, -1],
    ]);
    expect(host.stops).toBe(1);
    expect(host.lights).toEqual([[255, 128, 0.5]]);
    expect(host.statuses).toEqual(["searching", ""]);
  });

  test("move() rejects non-integers with a Lua error at the call site", () => {
    const { vm } = makeVM(rt, "function step()\n  move(0.5, 0)\nend");
    const r = vm.step();
    expect(r.status).toBe("error");
    if (r.status === "error") {
      expect(r.error.message).toMatch(/^script:2: bad argument #1 to 'move'/);
      expect(r.error.line).toBe(2);
    }
  });

  test("neighbors() and nested data round-trip", () => {
    const host = mockHost();
    host.neighborList = [
      {
        id: 2,
        dx: 1,
        dy: -1,
        dist: 1,
        data: { role: "scout", n: 3, f: 2.5, ok: true, list: [10, 20, "x"], nested: { a: { b: "c" } }, none: null },
      },
      { id: 5, dx: -2, dy: 0, dist: 2, data: {} },
    ];
    const { vm } = makeVM(
      rt,
      `
      function step()
        local ns = neighbors()
        log(#ns)
        for i, n in ipairs(ns) do
          log(n.id, n.dx, n.dy, n.dist, math.type(n.dist), type(n.data))
        end
        local d = ns[1].data
        log(d.role, d.n, math.type(d.n), d.f, d.ok, #d.list, d.list[3], d.nested.a.b, d.none)
        -- send it back out unchanged
        broadcast("echo", d)
        broadcast("arr", {1, 2.5, "three", {x = 1}})
        broadcast("empty", {})
        broadcast("nothing", nil)
      end`,
      { host },
    );
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual([
      "2",
      "2\t1\t-1\t1\tinteger\ttable",
      "5\t-2\t0\t2\tinteger\ttable",
      "scout\t3\tinteger\t2.5\ttrue\t3\tx\tc\tnil",
    ]);
    const sent = Object.fromEntries(host.broadcasts);
    // null fields disappear in Lua (nil), so they are absent on the way back
    expect(sent.echo).toEqual({ role: "scout", n: 3, f: 2.5, ok: true, list: [10, 20, "x"], nested: { a: { b: "c" } } });
    expect(sent.arr).toEqual([1, 2.5, "three", { x: 1 }]);
    expect(sent.empty).toEqual({});
    expect(sent.nothing).toBeNull();
  });

  test("mixed and non-sequence tables become objects with string keys", () => {
    const { vm, host } = makeVM(
      rt,
      `function step()
        broadcast("a", {1, 2, x = 3})
        broadcast("b", {[1] = "a", [3] = "c"})
        broadcast("c", {[true] = 1, [1.5] = 2})
      end`,
    );
    expect(vm.step()).toMatchObject({ status: "ok" });
    const sent = Object.fromEntries(host.broadcasts);
    expect(sent.a).toEqual({ "1": 1, "2": 2, x: 3 });
    expect(sent.b).toEqual({ "1": "a", "3": "c" });
    expect(sent.c).toEqual({ true: 1, "1.5": 2 });
  });

  test("broadcast caps: cycles, depth, size and unsupported types raise Lua errors", () => {
    const cases: [string, RegExp][] = [
      ["local t = {} t.self = t broadcast('k', t)", /nested too deeply/],
      ["local t = {} for i = 1, 30 do t = {t} end broadcast('k', t)", /nested too deeply/],
      ["broadcast('k', string.rep('x', 100000))", /too large/],
      ["local t = {} for i = 1, 5000 do t[i] = i end broadcast('k', t)", /too many elements/],
      ["broadcast('k', print)", /cannot send a function value/],
      ["broadcast('k', {f = print})", /cannot send a function value/],
      ["broadcast('k', {[{}] = 1})", /table keys must be/],
    ];
    for (const [code, re] of cases) {
      const { vm, host } = makeVM(rt, `function step()\n  ${code}\nend`);
      const r = vm.step();
      expect(r.status, code).toBe("error");
      if (r.status === "error") {
        expect(r.error.message, code).toMatch(re);
        expect(r.error.line, code).toBe(2);
      }
      expect(host.broadcasts).toEqual([]);
    }
  });

  test("log and print format like print(): tostring each, tab separated", () => {
    const { vm, host } = makeVM(
      rt,
      `function step()
        log("a", 1, 2.0, nil, true, false, 1e100, -0.0, 3 // 2, 7 / 2)
        print("via print", 42)
        log()
        local obj = setmetatable({}, {__tostring = function() return "OBJ" end})
        log(obj)
      end`,
    );
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["a\t1\t2.0\tnil\ttrue\tfalse\t1e+100\t-0.0\t1\t3.5", "via print\t42", "", "OBJ"]);
  });

  test("HostError becomes a Lua error at the call site; the drone keeps working", () => {
    const host = mockHost({
      move(_d, dx, dy) {
        if (dx !== 0 && dy !== 0) throw new HostError("diagonal moves are not allowed");
      },
    });
    const { vm } = makeVM(
      rt,
      `ticks = 0
      function step()
        ticks = ticks + 1
        if ticks == 1 then
          move(1, 1)
        end
        local ok, err = pcall(move, 1, 1)
        log(ok, err)
      end`,
      { host },
    );
    const r = vm.step();
    expect(r.status).toBe("error");
    if (r.status === "error") {
      expect(r.error.message).toBe("script:5: diagonal moves are not allowed");
      expect(r.error.line).toBe(5);
      expect(isEngineError(r.error)).toBe(false);
    }
    // a script can catch HostErrors
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["false\tdiagonal moves are not allowed"]);
  });

  test("other JS exceptions are engine errors: distinguishable and not catchable by pcall", () => {
    const bug = new TypeError("cannot read properties of undefined");
    const host = mockHost({
      neighbors() {
        throw bug;
      },
    });
    const { vm } = makeVM(
      rt,
      `n = 0
      function step()
        n = n + 1
        if n == 1 then
          local ok = pcall(neighbors)
          log("swallowed?", ok)
        end
        log("tick", n)
      end`,
      { host },
    );
    const r = vm.step();
    expect(r.status).toBe("error");
    if (r.status === "error") {
      // called through pcall, so the C-level caller has no line; the stack still does
      expect(r.error.message).toBe("internal engine error in neighbors(): cannot read properties of undefined");
      expect(r.error.line).toBe(5);
      expect(isEngineError(r.error)).toBe(true);
      expect(engineErrorCause(r.error)).toBe(bug);
    }
    expect(host.logs).toEqual([]);
    expect(vm.step()).toMatchObject({ status: "ok" });
    expect(host.logs).toEqual(["tick\t2"]);
  });
});
