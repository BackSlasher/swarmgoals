// Link previews: index.html carries the OpenGraph / Twitter card tags with
// absolute URLs once built, and the images they point at exist in public/.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_SITE_URL, siteUrlPlugin } from "../vite.config";

const root = new URL("../", import.meta.url);
const source = readFileSync(new URL("index.html", root), "utf8");

/** index.html as the build writes it, with $SITE_URL = `url` (or the default). */
function built(url?: string): string {
  const hook = siteUrlPlugin(url).transformIndexHtml as (html: string) => string;
  return hook(source);
}

/** The content of <meta property|name="key">, or undefined. */
function meta(html: string, key: string): string | undefined {
  const m = html.match(new RegExp(`<meta (?:property|name)="${key.replace(/[.:]/g, "\\$&")}" content="([^"]*)"`));
  return m?.[1];
}

describe("link preview tags", () => {
  it("are all in index.html's head, non-empty", () => {
    const head = source.slice(0, source.indexOf("</head>"));
    for (const key of [
      "description",
      "og:type",
      "og:site_name",
      "og:title",
      "og:description",
      "og:url",
      "og:image",
      "og:image:width",
      "og:image:height",
      "og:image:alt",
      "twitter:card",
      "twitter:title",
      "twitter:description",
      "twitter:image",
    ]) {
      expect(meta(head, key), key).toBeTruthy();
    }
    expect(meta(head, "twitter:card")).toBe("summary_large_image");
    expect(head).toContain('<link rel="icon" href="/favicon.svg"');
    expect(head).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png"');
  });

  it("point at absolute URLs on the production site by default", () => {
    const html = built(undefined);
    expect(html).not.toContain("%SITE_URL%");
    expect(meta(html, "og:url")).toBe(DEFAULT_SITE_URL);
    expect(meta(html, "og:image")).toBe(`${DEFAULT_SITE_URL}og.png`);
    expect(meta(html, "twitter:image")).toBe(`${DEFAULT_SITE_URL}og.png`);
  });

  it("follow $SITE_URL, with or without a trailing slash", () => {
    expect(meta(built("https://example.test/game"), "og:image")).toBe("https://example.test/game/og.png");
    expect(meta(built("https://example.test/"), "og:url")).toBe("https://example.test/");
  });

  it("have their images in public/, og.png at the size the tags say", () => {
    const png = readFileSync(new URL("public/og.png", root));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([Number(meta(source, "og:image:width")), Number(meta(source, "og:image:height"))]);
    expect(png.length, "og.png stays small for scrapers").toBeLessThan(500_000);
    const icon = readFileSync(new URL("public/apple-touch-icon.png", root));
    expect([icon.readUInt32BE(16), icon.readUInt32BE(20)]).toEqual([180, 180]);
    expect(readFileSync(new URL("public/favicon.svg", root), "utf8")).toContain("<svg");
  });
});
