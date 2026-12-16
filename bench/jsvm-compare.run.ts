// Node runner for bench/workloads.ts:
//   REPEATS=5 BENCH_OUT=/path/out.json npx vitest run -c bench/vitest.config.ts --silent=false
// WORKLOADS=gather,loop picks workloads by name; NO_COUNTS=1 skips the instruction-count pass.

import { readFileSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import type { LevelConfig } from "../src/engine/types";
import { runBench } from "./workloads";

const root = new URL("../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");

test("Lua vs JS", async () => {
  const { results, counts, table } = await runBench({
    sources: {
      crossingLevel: (JSON.parse(read("src/levels/act1/crossing_paths.json")) as { config: LevelConfig }).config,
      crossing: { lua: read("src/levels/solutions/crossing_paths.lua"), js: read("src/levels/js/solutions/crossing_paths.js") },
      gather: { lua: read("scripts/gather.lua"), js: read("scripts/gather.js") },
    },
    repeats: Number(process.env.REPEATS ?? 5),
    only: process.env.WORKLOADS?.split(","),
    counts: !process.env.NO_COUNTS,
    loadavg: () => readFileSync("/proc/loadavg", "utf8").split(" ").slice(0, 3).map(Number),
    log: (s) => process.stderr.write(s + "\n"),
  });
  console.log(table);
  if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, JSON.stringify({ results, counts }, null, 1));
});
