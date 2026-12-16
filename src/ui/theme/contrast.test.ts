// Every theme's text tokens pass WCAG AA (4.5:1) against the surfaces they sit
// on. Translucent surfaces are composited over the lighter end of the page
// background (the worst case for light text).

import { describe, expect, it } from "vitest";
import { composite, contrast, parseHex } from "./contrast";
import { THEMES, cssVars, themeForLevel, DEFAULT_THEME, isThemeId } from "./index";
import { LEVELS } from "../../levels/index";

const AA = 4.5;

/** The lighter end of the page gradient (the first hex colour in bgGradient). */
function pageLight(bgGradient: string, bg: string): string {
  const hexes = bgGradient.match(/#[0-9a-f]{6}\b/gi) ?? [bg];
  return hexes.map((h) => ({ h, l: parseHex(h).rgb.reduce((a, b) => a + b, 0) })).sort((a, b) => b.l - a.l)[0]!.h;
}

/** First hex colour of a token that may be a gradient. */
const firstHex = (v: string) => v.match(/#[0-9a-f]{6,8}\b/i)![0];

export function contrastTable(id: keyof typeof THEMES): { pair: string; ratio: number }[] {
  const t = THEMES[id];
  const u = t.ui;
  const c = t.code;
  const page = pageLight(u.bgGradient, u.bg);
  const surfaces: Record<string, readonly [number, number, number]> = {
    "page": composite(page),
    "panel": composite(page, u.panel),
    "raised": composite(page, u.panel, u.panelRaised),
    "surface": composite(u.surface),
    "well": composite(u.well),
  };
  const rows: { pair: string; ratio: number }[] = [];
  const check = (fg: string, fgName: string, bg: readonly [number, number, number], bgName: string) =>
    rows.push({ pair: `${fgName} on ${bgName}`, ratio: contrast(parseHex(fg).rgb, bg) });
  // Every text colour on every surface, except list items ("raised"), which only carry text, muted and the cool accents.
  for (const [sName, s] of Object.entries(surfaces)) {
    const keys = sName === "raised" ? (["text", "muted", "accent2", "accent3", "success", "warning"] as const) : (["text", "muted", "accent", "accent2", "accent3", "success", "danger", "warning"] as const);
    for (const k of keys) check(u[k], `ui.${k}`, s, sName);
  }
  // The plan table in the Plan tab (src/ui/planPanel.ts): a glass block (text at 7%) on the panel; hovered and
  // linked rows add accent2 at 16%, and their muted index turns to text (app.css .lp-plan-table tr.hl).
  const hexA = (hex: string, a: number) => hex.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, "0");
  const planBlock = composite(page, u.panel, hexA(u.text, 0.07));
  const planRow = composite(page, u.panel, hexA(u.text, 0.07), hexA(u.accent2, 0.16));
  for (const k of ["text", "muted", "accent2", "accent3"] as const) check(u[k], `ui.${k}`, planBlock, "plan block");
  check(u.text, "ui.text", planRow, "plan row (hovered)");
  // "How to proceed" box (app.css .lp-nudge): accent2 at 9% on the panel; code spans add glass (text at 7%).
  const nudgeBox = composite(page, u.panel, hexA(u.accent2, 0.09));
  for (const k of ["text", "muted", "accent2"] as const) check(u[k], `ui.${k}`, nudgeBox, "nudge box");
  check(u.text, "ui.text", composite(page, u.panel, hexA(u.accent2, 0.09), hexA(u.text, 0.07)), "nudge code span");
  // The Results tab (app.css .outcome, .tests-table, .problem). Toned kickers, test results and problem rows
  // sit on the bare panel (danger fails on any tint of it); a card's tone tints only its lower right, under
  // text, muted and drone links (accent2 at 14% on top). The live card is glass (text at 7%) with warnings.
  for (const tone of ["danger", "success", "warning", "accent2"] as const) {
    const card = composite(page, u.panel, hexA(u[tone], 0.08));
    for (const k of ["text", "muted"] as const) check(u[k], `ui.${k}`, card, `${tone} outcome card (tinted corner)`);
    check(u.accent2, "ui.accent2", composite(page, u.panel, hexA(u[tone], 0.08), hexA(u.accent2, 0.14)), `drone link on the ${tone} card`);
  }
  check(u.warning, "ui.warning", planBlock, "live outcome card");
  // Score pills on the solved card are outlines only (a glass fill would take muted under AA there): muted
  // units, text and accent3 (new best) numbers on the card's tinted corner.
  const pill = composite(page, u.panel, hexA(u.success, 0.08));
  for (const k of ["text", "muted", "accent3"] as const) check(u[k], `ui.${k}`, pill, "score pill on the solved card");
  // The debug strip under the editor (app.css #debugBar): the well, tinted with warning at 9% while paused.
  const strip = composite(u.well, hexA(u.warning, 0.09));
  for (const k of ["text", "warning"] as const) check(u[k], `ui.${k}`, strip, "debug strip (paused)");
  // Dock tabs: the selected tab is glass-hi (text at 13%) on the panel, with text only.
  check(u.text, "ui.text", composite(page, u.panel, hexA(u.text, 0.13)), "selected dock tab");
  for (const k of ["accent", "accent2", "accent3", "accentEnd", "success", "danger", "warning", "text"] as const) check(u.onAccent, "ui.onAccent", composite(u[k]), `ui.${k}`);
  const codeBgs: Record<string, readonly [number, number, number]> = {
    "code.bg": composite(c.bg),
    "pausedLine": composite(c.bg, firstHex(c.pausedLine)),
    "errorLine": composite(c.bg, firstHex(c.errorLine)),
    "selection": composite(c.bg, c.selection),
  };
  for (const [bName, b] of Object.entries(codeBgs)) {
    for (const k of ["text", "keyword", "function", "number", "string", "comment", "punctuation", "builtin"] as const) check(c[k], `code.${k}`, b, bName);
  }
  check(c.gutterText, "code.gutterText", codeBgs["code.bg"]!, "code.bg");
  check(c.gutterActiveText, "code.gutterActiveText", codeBgs["pausedLine"]!, "pausedLine");
  return rows;
}

describe("theme contrast (WCAG AA)", () => {
  for (const id of Object.keys(THEMES) as (keyof typeof THEMES)[]) {
    it(`${id}: text and code tokens reach ${AA}:1`, () => {
      const rows = contrastTable(id);
      if (process.env.CONTRAST_TABLE) console.log(rows.map((r) => `${r.ratio.toFixed(2).padStart(6)}  ${r.pair}`).join("\n"));
      const failing = rows.filter((r) => r.ratio < AA).map((r) => `${r.pair}: ${r.ratio.toFixed(2)}`);
      expect(failing).toEqual([]);
    });
  }
});

describe("theme registry", () => {
  it("every level resolves to a known theme; Act 1 and the sandbox use neon-night", () => {
    for (const l of LEVELS) expect(isThemeId(themeForLevel(l)), l.id).toBe(true);
    expect(themeForLevel(LEVELS.find((l) => l.act === 1))).toBe("neon-night");
    expect(themeForLevel(null)).toBe(DEFAULT_THEME);
    expect(DEFAULT_THEME).toBe("neon-night");
  });

  it("a level's own theme field wins over its act's; unknown ids fall back", () => {
    expect(themeForLevel({ act: 1, theme: "neon-night" })).toBe("neon-night");
    expect(themeForLevel({ act: 1, theme: "no-such-theme" })).toBe("neon-night");
    expect(themeForLevel({ act: 99 })).toBe(DEFAULT_THEME);
  });

  it("exposes the tokens as CSS custom properties", () => {
    const v = cssVars(THEMES["neon-night"]);
    expect(v["--text"]).toBe("#EFE9FF");
    expect(v["--panel-raised"]).toBeDefined();
    expect(v["--code-keyword"]).toBeDefined();
    expect(v["--font-mono"]).toMatch(/JetBrains Mono/);
  });
});
