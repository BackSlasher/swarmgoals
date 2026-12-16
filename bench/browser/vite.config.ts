// Builds the browser VM benchmark:  npx vite build -c bench/browser/vite.config.ts
import { defineConfig } from "vite";

export default defineConfig({
  root: new URL(".", import.meta.url).pathname,
  base: "./",
  worker: { format: "es" },
  build: { outDir: process.env.BENCH_DIST ?? "dist", emptyOutDir: true },
});
