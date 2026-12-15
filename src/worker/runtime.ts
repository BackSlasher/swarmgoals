// LuaRuntime factory. The worker never constructs a runtime directly.

import { MockLuaRuntime } from "../engine/mockvm";
import { MOCK_PROGRAMS } from "../engine/mockprograms";
import type { LoadLuaRuntime, LuaRuntime } from "../vm/types";
import type { RuntimeKind } from "./protocol";

// The real runtime is picked up from src/vm/index.ts when that file exists.
// import.meta.glob resolves at build time and yields {} while the file is
// missing, so this compiles and builds before the VM layer lands.
//
// TODO(vm integration): once src/vm/index.ts exists, this can become a plain
//   import { loadLuaRuntime } from "../vm/index";
// and the glob lookup below can go.
const vmModules = import.meta.glob<{ loadLuaRuntime: LoadLuaRuntime }>("../vm/index.ts");

/** Default runtime for the UI. Flip to "lua" once the real VM is integrated. */
export const DEFAULT_RUNTIME: RuntimeKind = "mock";

let luaRuntime: Promise<LuaRuntime> | null = null;

export function luaRuntimeAvailable(): boolean {
  return "../vm/index.ts" in vmModules;
}

export async function createRuntime(kind: RuntimeKind): Promise<LuaRuntime> {
  if (kind === "mock") return new MockLuaRuntime(MOCK_PROGRAMS);
  const load = vmModules["../vm/index.ts"];
  if (!load) throw new Error("Lua runtime not available yet (src/vm/index.ts is missing); use the mock runtime");
  // One wasm module per worker, shared by every world built afterwards.
  luaRuntime ??= load().then((m) => m.loadLuaRuntime());
  return luaRuntime;
}
