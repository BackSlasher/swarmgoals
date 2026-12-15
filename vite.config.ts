import { defineConfig } from "vitest/config";

export default defineConfig({
  // GitHub Pages serves the site under /<repo>/; the deploy workflow sets BASE_PATH.
  base: process.env.BASE_PATH ?? "/",
  worker: { format: "es" },
  test: { include: ["src/**/*.test.ts", "test/**/*.test.ts"] },
});
