// LuaRuntime factory. The worker never constructs a runtime directly.

import { MockLuaRuntime } from "../engine/mockvm";
import { MOCK_PROGRAMS } from "../engine/mockprograms";
import type { LuaRuntime } from "../vm/types";
import { loadLuaRuntime } from "../vm/index";
import { loadJsRuntime } from "../jsvm/vm";
import type { RuntimeKind } from "./protocol";

export async function createRuntime(kind: RuntimeKind): Promise<LuaRuntime> {
  if (kind === "mock") return new MockLuaRuntime(MOCK_PROGRAMS);
  if (kind === "js") return loadJsRuntime();
  // A fresh wasm module per world (a few ms; the .wasm is HTTP-cached). Linear
  // memory never shrinks, so a shared module would keep the high-water mark of
  // every earlier world: rewind checkpoints copy memory up to the program break
  // and would stay as large as the biggest world ever loaded. A fresh heap also
  // makes every load of the same level, code and seed byte-identical, so even
  // address-dependent behaviour (pairs() over table keys) repeats across resets.
  return loadLuaRuntime();
}
