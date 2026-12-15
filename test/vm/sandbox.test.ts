import { beforeAll, expect, test } from "vitest";
import { loadLuaRuntime, type LuaRuntime } from "../../src/vm/index";
import { makeVM } from "./helpers";

let rt: LuaRuntime;
beforeAll(async () => {
  rt = await loadLuaRuntime();
});

test("dangerous globals and libraries are absent", () => {
  const { vm, host } = makeVM(
    rt,
    `function step()
      local names = {
        "io", "os", "package", "debug", "coroutine", "utf8",
        "load", "loadfile", "dofile", "require", "collectgarbage", "loadstring",
        "warn", "module", "setfenv", "getfenv", "newproxy",
      }
      for _, n in ipairs(names) do
        if _G[n] ~= nil then log("present: " .. n) end
      end
      if string.dump ~= nil then log("present: string.dump") end
      if getmetatable("").__index.dump ~= nil then log("present: (''):dump") end
      log("checked")
    end`,
  );
  expect(vm.step()).toMatchObject({ status: "ok" });
  expect(host.logs).toEqual(["checked"]);
});

test("the expected libraries and API are present", () => {
  const { vm, host } = makeVM(
    rt,
    `function step()
      local want = {
        "assert", "error", "getmetatable", "ipairs", "next", "pairs", "pcall",
        "print", "rawequal", "rawget", "rawlen", "rawset", "select",
        "setmetatable", "tonumber", "tostring", "type", "xpcall",
        "id", "pos", "move", "stop", "neighbors", "broadcast", "light", "status", "log",
      }
      for _, n in ipairs(want) do
        if type(_G[n]) ~= "function" then log("missing: " .. n) end
      end
      log(type(string.format), type(table.insert), type(math.sin), type(math.random), _VERSION)
    end`,
  );
  expect(vm.step()).toMatchObject({ status: "ok" });
  expect(host.logs).toEqual(["function\tfunction\tfunction\tfunction\tLua 5.4"]);
});

test("math.randomseed is disabled", () => {
  const { vm } = makeVM(rt, "function step()\n  math.randomseed(1)\nend");
  const r = vm.step();
  expect(r.status).toBe("error");
  if (r.status === "error") expect(r.error.message).toMatch(/^script:2: math.randomseed is disabled/);
});

test("__gc metamethods are rejected (finalizers would run without hooks)", () => {
  const { vm } = makeVM(rt, "function step()\n  setmetatable({}, {__gc = function() while true do end end})\nend");
  const r = vm.step();
  expect(r.status).toBe("error");
  if (r.status === "error") expect(r.error.message).toMatch(/__gc metamethods are not allowed/);
  // ordinary metatables still work
  const ok = makeVM(rt, "function step() local t = setmetatable({}, {__index = function() return 5 end}) log(t.x) end");
  expect(ok.vm.step()).toMatchObject({ status: "ok" });
  expect(ok.host.logs).toEqual(["5"]);
});

test("runaway C recursion is a Lua error, not a wasm crash", () => {
  const { vm } = makeVM(
    rt,
    `function step()
      local t = setmetatable({}, {})
      getmetatable(t).__index = function(tt, k) return tt[k] end
      return t.x
    end`,
    { limits: { instructionBudget: 10_000_000 } },
  );
  const r = vm.step();
  expect(r.status).toBe("error");
  if (r.status === "error") expect(r.error.message).toMatch(/stack overflow/);
  expect(vm.step().status).toBe("error"); // still usable, same error again
});

test("deep Lua recursion is a Lua error", () => {
  const { vm } = makeVM(rt, "local function f(n) return 1 + f(n + 1) end\nfunction step() f(1) end", {
    limits: { instructionBudget: 50_000_000, memoryCap: 64 << 20 },
  });
  const r = vm.step();
  expect(r.status).toBe("error");
  if (r.status === "error") expect(r.error.message).toMatch(/stack overflow/);
});
