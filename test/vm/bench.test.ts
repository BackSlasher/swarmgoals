// Benchmark, not an assertion: prints timings. Run with
//   npx vitest run test/vm/bench.test.ts --silent=false
import { expect, test } from "vitest";
import { loadLuaRuntime, type DroneVM, type Neighbor } from "../../src/vm/index";
import { mockHost } from "./helpers";

const SCRIPT = `
function step()
  local ns = neighbors()
  local sx, sy = 0, 0
  for i = 1, #ns do
    local n = ns[i]
    sx = sx + n.dx
    sy = sy + n.dy
  end
  if sx > 0 then move(1, 0) elseif sx < 0 then move(-1, 0) end
end
`;

const neighborList: Neighbor[] = Array.from({ length: 8 }, (_, i) => ({
  id: i + 2,
  dx: (i % 3) - 1,
  dy: Math.floor(i / 3) - 1,
  dist: 1,
  data: { role: "worker", heading: i },
}));

test("benchmark: N drones calling neighbors() every tick", async () => {
  const rt = await loadLuaRuntime();
  const host = mockHost({ neighbors: () => neighborList, move: () => {} });

  // memory per idle state
  const idle = rt.createDroneVM({
    drone: 0,
    seed: 1,
    limits: { instructionBudget: 10_000, budgetMode: "abort", memoryCap: 1 << 20 },
    host,
  });
  const bare = idle.memoryUsed();
  idle.load(SCRIPT, "script");
  idle.step();
  const loaded = idle.memoryUsed();
  console.log(`memory per state: ${bare} bytes fresh (sandbox + API), ${loaded} bytes with the bench script after one tick`);
  idle.dispose();

  for (const n of [20, 100, 500]) {
    const vms: DroneVM[] = [];
    for (let i = 0; i < n; i++) {
      const vm = rt.createDroneVM({
        drone: i,
        seed: i,
        limits: { instructionBudget: 10_000, budgetMode: "abort", memoryCap: 1 << 20 },
        host,
      });
      expect(vm.load(SCRIPT, "script").ok).toBe(true);
      vms.push(vm);
    }
    for (let t = 0; t < 20; t++) for (const vm of vms) vm.step(); // warm-up
    const ticks = 200;
    const t0 = performance.now();
    for (let t = 0; t < ticks; t++) for (const vm of vms) vm.step();
    const ms = (performance.now() - t0) / ticks;
    const r = vms[0]!.step();
    console.log(
      `${n} drones: ${ms.toFixed(3)} ms per tick (all drones), ${((ms / n) * 1000).toFixed(2)} us per drone step, ` +
        `${(r as { instructions: number }).instructions} Lua instructions per step`,
    );
    for (const vm of vms) vm.dispose();
  }
}, 120_000);
