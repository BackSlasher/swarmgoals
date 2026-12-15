import { defineConfig } from "vitest/config";

export default defineConfig({
  // GitHub Pages serves the site under /<repo>/; the deploy workflow sets BASE_PATH.
  base: process.env.BASE_PATH ?? "/",
  // Shown in debug reports: the commit when built by CI, else "local".
  define: { __APP_VERSION__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 12) ?? "local") },
  worker: { format: "es" },
  test: { include: ["src/**/*.test.ts", "test/**/*.test.ts"] },
});
