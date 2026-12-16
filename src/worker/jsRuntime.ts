// The drone JS runtime (src/jsvm/) as the app, verify and tests use it.
//
// Ids are 0-based everywhere: the engine numbers drones 0..n-1 and id(),
// neighbour ids and plan rows all agree, so plan()[id()] is a drone's own row.
//
// TODO(jsvm 0-based ids): the spike's JsDroneVM still converts from the old
// 1-based engine ids (`h.id(d) - 1` and `n.id - 1` in src/jsvm/vm.ts). Until
// that conversion is removed there, this shim hands the VM 1-based ids so the
// player sees 0-based ones. Remove the shim and the `- 1`s together;
// src/worker/jsRuntime.test.ts fails if only one of them goes.

import { JsRuntime } from "../jsvm/vm";
import type { DroneVMOptions, HostBridge, LuaRuntime } from "../vm/types";

function oneBasedForJsvm(host: HostBridge): HostBridge {
  return {
    id: (d) => host.id(d) + 1,
    pos: (d) => host.pos(d),
    move: (d, dx, dy) => host.move(d, dx, dy),
    stop: (d) => host.stop(d),
    neighbors: (d) => host.neighbors(d).map((n) => ({ ...n, id: n.id + 1 })),
    broadcast: (d, k, v) => host.broadcast(d, k, v),
    light: (d, r, g, b) => host.light(d, r, g, b),
    status: (d, label) => host.status(d, label),
    log: (d, text) => host.log(d, text),
    callSite: (d, line, fn) => host.callSite?.(d, line, fn),
  };
}

class DroneJsRuntime extends JsRuntime {
  override createDroneVM(opts: DroneVMOptions) {
    return super.createDroneVM({ ...opts, host: oneBasedForJsvm(opts.host) });
  }
}

/** A fresh JS runtime (one per world). */
export function createJsRuntime(): LuaRuntime {
  return new DroneJsRuntime();
}
