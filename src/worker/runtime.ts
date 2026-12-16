// Runtime factory. The worker never constructs a runtime directly.
//
// Drone code is JavaScript (the strict subset in src/jsvm/).

import { MockRuntime } from "../engine/mockvm";
import { MOCK_PROGRAMS } from "../engine/mockprograms";
import type { DroneRuntime } from "../engine/vm";
import { createJsRuntime } from "./jsRuntime";
import type { RuntimeKind } from "./protocol";

export async function createRuntime(kind: RuntimeKind): Promise<DroneRuntime> {
  if (kind === "mock") return new MockRuntime(MOCK_PROGRAMS);
  // A fresh runtime per world, so nothing carries over between loads.
  return createJsRuntime();
}
