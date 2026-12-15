// WCAG 2.x contrast helpers for theme tokens (used by contrast.test.ts).

export type Rgb = readonly [number, number, number];

/** Parse "#rgb", "#rrggbb" or "#rrggbbaa" into [r, g, b] and alpha (0..1). */
export function parseHex(hex: string): { rgb: Rgb; a: number } {
  const h = hex.trim().replace(/^#/, "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(full)) throw new Error(`not a hex colour: ${hex}`);
  const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
  return { rgb: [n(0), n(2), n(4)], a: full.length === 8 ? n(6) / 255 : 1 };
}

/** `top` (possibly translucent) composited over each opaque colour in turn, bottom first. */
export function composite(...layers: string[]): Rgb {
  let out: [number, number, number] = [0, 0, 0];
  for (const layer of layers) {
    const { rgb, a } = parseHex(layer);
    out = [0, 1, 2].map((i) => out[i]! * (1 - a) + rgb[i]! * a) as [number, number, number];
  }
  return out;
}

export function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
