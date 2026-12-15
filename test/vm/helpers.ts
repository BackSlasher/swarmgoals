import type { DroneVM, HostBridge, LuaRuntime, LuaValue, Neighbor, VMLimits } from "../../src/vm/index";

export interface MockHost extends HostBridge {
  logs: string[];
  moves: [number, number][];
  broadcasts: [string, LuaValue][];
  lights: [number, number, number][];
  statuses: string[];
  stops: number;
  neighborList: Neighbor[];
  position: [number, number];
  calls: string[];
}

export function mockHost(overrides: Partial<HostBridge> = {}): MockHost {
  const h: MockHost = {
    logs: [],
    moves: [],
    broadcasts: [],
    lights: [],
    statuses: [],
    stops: 0,
    neighborList: [],
    position: [3, 4],
    calls: [],
    id(drone) {
      h.calls.push("id");
      return 100 + drone;
    },
    pos() {
      h.calls.push("pos");
      return h.position;
    },
    move(_d, dx, dy) {
      h.calls.push("move");
      h.moves.push([dx, dy]);
    },
    stop() {
      h.calls.push("stop");
      h.stops++;
    },
    neighbors() {
      h.calls.push("neighbors");
      return h.neighborList;
    },
    broadcast(_d, key, value) {
      h.calls.push("broadcast");
      h.broadcasts.push([key, value]);
    },
    light(_d, r, g, b) {
      h.calls.push("light");
      h.lights.push([r, g, b]);
    },
    status(_d, label) {
      h.calls.push("status");
      h.statuses.push(label);
    },
    log(_d, text) {
      h.logs.push(text);
    },
    ...overrides,
  };
  return h;
}

export const defaultLimits: VMLimits = {
  instructionBudget: 100_000,
  budgetMode: "abort",
  memoryCap: 1 << 20,
};

export function makeVM(
  rt: LuaRuntime,
  source: string,
  opts: { host?: MockHost; limits?: Partial<VMLimits>; seed?: number; drone?: number } = {},
): { vm: DroneVM; host: MockHost } {
  const host = opts.host ?? mockHost();
  const vm = rt.createDroneVM({
    drone: opts.drone ?? 1,
    seed: opts.seed ?? 42,
    limits: { ...defaultLimits, ...opts.limits },
    host,
  });
  const res = vm.load(source, "script");
  if (!res.ok) throw new Error(`load failed: ${JSON.stringify(res.error)}`);
  return { vm, host };
}
