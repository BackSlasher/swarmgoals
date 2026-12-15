import { describe, expect, it } from "vitest";
import { ANIMALS, animalIndex, animalOf, ANIMALS_MAX_DRONES, atlasSlot, ATLAS_COLS, ATLAS_ROWS, mascotLabel, showAnimals } from "./animals";

describe("toy animals", () => {
  it("are a fixed mapping by id: 1 duck, 2 frog, 3 cat, cycling", () => {
    expect(ANIMALS.length).toBeGreaterThanOrEqual(8);
    expect(ANIMALS.length).toBeLessThanOrEqual(ATLAS_COLS * ATLAS_ROWS);
    expect([1, 2, 3].map((id) => animalOf(id).name)).toEqual(["duck", "frog", "cat"]);
    expect(animalIndex(1 + ANIMALS.length)).toBe(0);
    expect(new Set(ANIMALS.map((a) => a.name)).size).toBe(ANIMALS.length);
    // Crossing paths has 12 drones: every one gets a different animal
    expect(new Set(Array.from({ length: 12 }, (_, i) => animalIndex(i + 1))).size).toBe(12);
  });
  it("words a mascot", () => {
    expect(mascotLabel(3)).toBe("the cat (drone 3)");
  });
  it("are shown with assigned cells, or up to a drone count", () => {
    expect(showAnimals(500, true)).toBe(true);
    expect(showAnimals(ANIMALS_MAX_DRONES, false)).toBe(true);
    expect(showAnimals(ANIMALS_MAX_DRONES + 1, false)).toBe(false);
    expect(showAnimals(500, false, "on")).toBe(true);
    expect(showAnimals(5, true, "off")).toBe(false);
  });
  it("atlas slots are laid out left to right, top to bottom", () => {
    expect(atlasSlot(0)).toEqual({ x: 0, y: 0 });
    expect(atlasSlot(ATLAS_COLS + 1)).toEqual({ x: 128, y: 128 });
  });
});
