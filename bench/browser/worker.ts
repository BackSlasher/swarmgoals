import crossingJson from "../../src/levels/act1/crossing_paths.json";
import crossingLua from "../../src/levels/solutions/crossing_paths.lua?raw";
import crossingJs from "../../src/levels/js/solutions/crossing_paths.js?raw";
import gatherLua from "../../scripts/gather.lua?raw";
import gatherJs from "../../scripts/gather.js?raw";
import type { LevelConfig } from "../../src/engine/types";
import { runBench } from "../workloads";

const scope = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent<{ repeats: number; only?: string[] }>) => void) | null };
scope.onmessage = async (e) => {
  try {
    const r = await runBench({
      sources: { crossingLevel: (crossingJson as unknown as { config: LevelConfig }).config, crossing: { lua: crossingLua, js: crossingJs }, gather: { lua: gatherLua, js: gatherJs } },
      repeats: e.data.repeats,
      only: e.data.only,
      log: (s) => scope.postMessage({ log: s }),
    });
    scope.postMessage({ done: r });
  } catch (err) {
    scope.postMessage({ error: String(err instanceof Error ? err.stack : err) });
  }
};
