// Which build is running: a small commit link in the top bar, so a play-tester
// can tell whether they have the latest deploy. Values come from vite.config.ts.

declare const __APP_VERSION__: string;
declare const __APP_COMMIT_URL__: string;
declare const __APP_DATE__: string;

export interface BuildInfo {
  /** Short commit hash, or "local" for a dev build. */
  version: string;
  /** The commit on GitHub, or "" for a local build. */
  url: string;
  /** Commit date YYYY-MM-DD, or "". */
  date: string;
}

export function buildInfo(): BuildInfo {
  return {
    version: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "local",
    url: typeof __APP_COMMIT_URL__ === "string" ? __APP_COMMIT_URL__ : "",
    date: typeof __APP_DATE__ === "string" ? __APP_DATE__ : "",
  };
}

/** The top-bar badge: "a123bac · 2026-12-16", linking to the commit when known. */
export function buildBadge(info: BuildInfo = buildInfo()): HTMLElement {
  const text = info.version === "local" ? "dev build" : [info.version.slice(0, 7), info.date].filter(Boolean).join(" · ");
  const e = document.createElement(info.url ? "a" : "span");
  e.id = "build";
  e.textContent = text;
  if (e instanceof HTMLAnchorElement) {
    e.href = info.url;
    e.target = "_blank";
    e.rel = "noopener";
    e.title = `Built from commit ${info.version}. Open it on GitHub.`;
  } else e.title = "Built locally, not from a pushed commit.";
  return e;
}
