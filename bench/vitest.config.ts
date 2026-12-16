// Runs the benchmarks and the fuzzer in bench/*.run.ts (not part of `npm test`):
//   npx vitest run -c bench/vitest.config.ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["bench/**/*.run.ts"], testTimeout: 3_600_000, hookTimeout: 600_000, fileParallelism: false },
});
