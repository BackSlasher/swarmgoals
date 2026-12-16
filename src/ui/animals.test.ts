import { describe, expect, it } from "vitest";
import { ANIMALS, animalIndex, animalOf, atlasSlot, ATLAS_COLS, ATLAS_ROWS, mascotLabel, showAnimals } from "./animals";

describe("toy animals", () => {
  it("are a fixed mapping by id: 0 duck, 1 frog, 2 cat, cycling", () => {
    expect(ANIMALS.length).toBeGreaterThanOrEqual(8);
    expect(ANIMALS.length).toBeLessThanOrEqual(ATLAS_COLS * ATLAS_ROWS);
    expect([0, 1, 2].map((id) => animalOf(id).name)).toEqual(["duck", "frog", "cat"]);
    expect(animalIndex(ANIMALS.length)).toBe(0);
    expect(new Set(ANIMALS.map((a) => a.name)).size).toBe(ANIMALS.length);
    // Crossing paths has 12 drones: every one gets a different animal
    expect(new Set(Array.from({ length: 12 }, (_, i) => animalIndex(i))).size).toBe(12);
  });
  it("words a mascot", () => {
    expect(mascotLabel(2)).toBe("the cat (drone 2)");
    expect(mascotLabel(0)).toBe("the duck (drone 0)");
  });
  it("are shown only with assigned cells, unless forced", () => {
    expect(showAnimals(true)).toBe(true);
    expect(showAnimals(false)).toBe(false);
    expect(showAnimals(false, "on")).toBe(true);
    expect(showAnimals(true, "off")).toBe(false);
  });
  it("atlas slots are laid out left to right, top to bottom", () => {
    expect(atlasSlot(0)).toEqual({ x: 0, y: 0 });
    expect(atlasSlot(ATLAS_COLS + 1)).toEqual({ x: 128, y: 128 });
  });
});
