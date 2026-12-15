// LuaRuntime factory. The worker never constructs a runtime directly.

import { MockLuaRuntime } from "../engine/mockvm";
import { MOCK_PROGRAMS } from "../engine/mockprograms";
import type { LuaRuntime } from "../vm/types";
import { loadLuaRuntime } from "../vm/index";
import type { RuntimeKind } from "./protocol";

let luaRuntime: Promise<LuaRuntime> | null = null;

export async function createRuntime(kind: RuntimeKind): Promise<LuaRuntime> {
  if (kind === "mock") return new MockLuaRuntime(MOCK_PROGRAMS);
  // One wasm module per worker, shared by every world built afterwards.
  luaRuntime ??= loadLuaRuntime();
  return luaRuntime;
}
