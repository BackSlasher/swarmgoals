import { describe, expect, it } from "vitest";
import { MemoryStore } from "../storage";
import { SandboxStore } from "./store";

describe("SandboxStore", () => {
  it("creates, renames, saves code, duplicates and deletes, and persists", () => {
    const mem = new MemoryStore();
    let t = 1000;
    const s = new SandboxStore(mem, () => t++);
    const a = s.create("  Mine ", "gather-20", "function step() end");
    expect(a).toMatchObject({ name: "Mine", baseWorld: "gather-20", code: "function step() end", createdAt: 1000 });
    s.rename(a.id, "Renamed");
    s.saveCode(a.id, "-- new");
    const b = s.duplicate(a.id)!;
    expect(b.id).not.toBe(a.id);
    expect(b).toMatchObject({ name: "Renamed (copy)", code: "-- new" });
    const again = new SandboxStore(mem);
    expect(again.list().map((x) => x.name)).toEqual(["Renamed", "Renamed (copy)"]);
    again.remove(a.id);
    expect(new SandboxStore(mem).list().map((x) => x.id)).toEqual([b.id]);
  });

  it("ignores corrupt entries", () => {
    const mem = new MemoryStore();
    mem.set("swarmgoals.sandboxes.v1", [{ id: 1 }, null, { id: "x", name: "ok", baseWorld: "walls", code: "", createdAt: 1 }]);
    expect(new SandboxStore(mem).list().map((x) => x.id)).toEqual(["x"]);
  });
});
