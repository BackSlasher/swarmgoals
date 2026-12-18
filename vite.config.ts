import { execSync } from "node:child_process";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** Where the production site lives (GitHub Pages); link previews need absolute URLs. */
export const DEFAULT_SITE_URL = "https://backslasher.github.io/swarmgoals/";

/**
 * Fills %SITE_URL% in index.html (og:url, og:image...) with the site's absolute
 * URL, ending in "/": $SITE_URL (the deploy workflow passes the Pages URL), else
 * the production URL. Dev builds get the production URL too: only crawlers read
 * these tags, and they only ever see the deployed site.
 */
export function siteUrlPlugin(siteUrl = process.env.SITE_URL || DEFAULT_SITE_URL): Plugin {
  const url = siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`;
  return {
    name: "swarmgoals:site-url",
    transformIndexHtml: (html) => html.replaceAll("%SITE_URL%", url),
  };
}

/** The commit date (YYYY-MM-DD) of HEAD, or "" outside a git checkout. */
function commitDate(): string {
  try {
    return execSync("git log -1 --format=%cs", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

export default defineConfig({
  // GitHub Pages serves the site under /<repo>/; the deploy workflow sets BASE_PATH.
  base: process.env.BASE_PATH ?? "/",
  // Shown in debug reports: the commit when built by CI, else "local".
  // The top bar links the build's commit (src/ui/buildInfo.ts).
  define: {
    __APP_VERSION__: JSON.stringify(process.env.GITHUB_SHA?.slice(0, 12) ?? "local"),
    __APP_COMMIT_URL__: JSON.stringify(process.env.GITHUB_SHA && process.env.GITHUB_REPOSITORY ? `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${process.env.GITHUB_REPOSITORY}/commit/${process.env.GITHUB_SHA}` : ""),
    __APP_DATE__: JSON.stringify(process.env.GITHUB_SHA ? commitDate() : ""),
  },
  plugins: [siteUrlPlugin()],
  worker: { format: "es" },
  test: { include: ["src/**/*.test.ts", "test/**/*.test.ts"] },
});
