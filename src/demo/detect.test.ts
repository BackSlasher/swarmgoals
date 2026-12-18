import { describe, expect, it } from "vitest";
import { DEMO_MAX_HEIGHT, DEMO_MAX_WIDTH, forcedMode, startMode, tooSmallForEditor, withoutDemoParam } from "./detect";

const at = (width: number, height: number, search = "", fullGame = false) => startMode({ width, height, search, fullGame });

describe("demo mode detection", () => {
  it("phones in either orientation and small tablets in portrait are too small; laptops and desktops are not", () => {
    expect(tooSmallForEditor(390, 844)).toBe(true); // phone, portrait
    expect(tooSmallForEditor(844, 390)).toBe(true); // phone, landscape
    expect(tooSmallForEditor(768, 1024)).toBe(true); // small tablet, portrait
    expect(tooSmallForEditor(1024, 768)).toBe(false); // tablet, landscape
    expect(tooSmallForEditor(1280, 720)).toBe(false);
    expect(tooSmallForEditor(1400, 900)).toBe(false);
  });

  it("the thresholds are strict: exactly the minimum gets the editor", () => {
    expect(tooSmallForEditor(DEMO_MAX_WIDTH, DEMO_MAX_HEIGHT)).toBe(false);
    expect(tooSmallForEditor(DEMO_MAX_WIDTH - 1, 900)).toBe(true);
    expect(tooSmallForEditor(1400, DEMO_MAX_HEIGHT - 1)).toBe(true);
  });

  it("?demo forces either mode", () => {
    expect(forcedMode("")).toBeNull();
    expect(forcedMode("?dev")).toBeNull();
    expect(forcedMode("?demo=1")).toBe("demo");
    expect(forcedMode("?demo")).toBe("demo");
    expect(forcedMode("?dev&demo=0")).toBe("app");
    expect(at(1400, 900, "?demo=1")).toBe("demo");
    expect(at(390, 844, "?demo=0")).toBe("app");
  });

  it("the URL wins over the saved choice, which wins over the size", () => {
    expect(at(390, 844)).toBe("demo");
    expect(at(390, 844, "", true)).toBe("app"); // "Open the full game anyway"
    expect(at(390, 844, "?demo=1", true)).toBe("demo");
    expect(at(1400, 900, "", false)).toBe("app");
  });

  it("leaving demo mode drops only the demo parameter", () => {
    expect(withoutDemoParam("?demo=1")).toBe("");
    expect(withoutDemoParam("?dev&demo=1&seed=3")).toBe("?dev=&seed=3");
    expect(withoutDemoParam("")).toBe("");
  });
});
