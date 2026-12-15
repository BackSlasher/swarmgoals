// The theme system. One identity everywhere (rounded toy shapes, flat
// shading, chunky rounded display type, the same layout); a theme only swaps
// the backdrop, palette and lighting. Each act names its theme; a level may
// override it with its own `theme` field.
//
// Interface:
//   currentTheme()          the active Theme (tokens in ./types.ts)
//   currentTheme().scene    the renderers' palette (2D canvas and 3D)
//   applyTheme(id)          switch: sets CSS custom properties on <html>,
//                           body[data-theme], and notifies onThemeChange()
//   onThemeChange(fn)       subscribe (returns an unsubscribe function)
//   themeForLevel(level)    level.theme ?? ACT_THEMES[level.act] ?? DEFAULT_THEME
//   cssVars(theme)          the custom properties as a plain record (for tests)
//
// CSS reads only the custom properties (see src/ui/style/app.css), so a new
// theme needs no CSS changes unless it wants a different backdrop.

import { neonNight } from "./neonNight";
import type { Theme, ThemeId } from "./types";

export type * from "./types";

export const THEMES: Readonly<Record<ThemeId, Theme>> = { "neon-night": neonNight };

/** Used by the sandbox and any act without an entry in ACT_THEMES. */
export const DEFAULT_THEME: ThemeId = "neon-night";

/** Each act's theme. Later acts get daytime themes (not designed yet). */
export const ACT_THEMES: Readonly<Partial<Record<number, ThemeId>>> = { 1: "neon-night" };

export function isThemeId(id: unknown): id is ThemeId {
  return typeof id === "string" && Object.hasOwn(THEMES, id);
}

/** The theme a level plays in: its own `theme` field, else its act's, else the default. */
export function themeForLevel(level: { act: number; theme?: string } | null | undefined): ThemeId {
  if (!level) return DEFAULT_THEME;
  if (isThemeId(level.theme)) return level.theme;
  return ACT_THEMES[level.act] ?? DEFAULT_THEME;
}

let current: Theme = THEMES[DEFAULT_THEME];
const listeners = new Set<(t: Theme) => void>();

export function currentTheme(): Theme {
  return current;
}

export function onThemeChange(fn: (t: Theme) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** The CSS custom properties for a theme: --<ui token>, --code-<token>, --font-<role>. */
export function cssVars(t: Theme): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(t.ui)) out[`--${kebab(k)}`] = v;
  for (const [k, v] of Object.entries(t.code)) out[`--code-${kebab(k)}`] = v;
  for (const [k, v] of Object.entries(t.fonts)) out[`--font-${k}`] = v;
  return out;
}

/** Make `id` the active theme. No-op (apart from the first call) when it is already active. */
export function applyTheme(id: ThemeId = DEFAULT_THEME, root: HTMLElement | undefined = globalThis.document?.documentElement): Theme {
  const t = THEMES[id] ?? THEMES[DEFAULT_THEME];
  const changed = t !== current;
  current = t;
  if (root && root.dataset.theme !== t.id) {
    for (const [k, v] of Object.entries(cssVars(t))) root.style.setProperty(k, v);
    root.dataset.theme = t.id;
    root.dataset.themeVariant = t.variant;
    const meta = root.ownerDocument.querySelector('meta[name="theme-color"]');
    meta?.setAttribute("content", t.ui.bg);
  }
  if (changed) for (const fn of listeners) fn(t);
  return t;
}
