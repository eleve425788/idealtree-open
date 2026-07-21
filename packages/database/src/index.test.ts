import { describe, expect, it } from "vitest";
import { createDatabase } from "./index.js";

describe("@idealtree/database", () => {
  it("puts and gets documents", async () => {
    const db = createDatabase({ nodeId: "node-a" });
    const notes = db.collection("notes");

    const saved = await notes.put("n1", { title: "Offline first", body: "works" });
    expect(saved.meta.version["node-a"]).toBe(1);

    const loaded = await notes.get<{ title: string; body: string }>("n1");
    expect(loaded?.data.title).toBe("Offline first");
  });

  it("soft-deletes documents", async () => {
    const db = createDatabase({ nodeId: "node-a" });
    await db.put("items", "i1", { name: "x" });
    expect(await db.delete("items", "i1")).toBe(true);
    expect(await db.get("items", "i1")).toBeNull();

    const raw = await db.getRaw("items", "i1");
    expect(raw?.meta.deleted).toBe(true);
  });

  it("merges concurrent remote edits with LWW", async () => {
    const a = createDatabase({ nodeId: "a" });
    const b = createDatabase({ nodeId: "b" });

    await a.put("docs", "d1", { v: "from-a" });
    await b.put("docs", "d1", { v: "from-b" });

    const remote = (await b.get("docs", "d1"))!;
    // Ensure remote is newer for deterministic LWW
    const newer = {
      ...remote,
      meta: { ...remote.meta, updatedAt: Date.now() + 1000 },
    };

    const merged = await a.applyRemote(newer);
    expect(merged.data).toEqual({ v: "from-b" });
    expect(merged.meta.version.a).toBe(1);
    expect(merged.meta.version.b).toBe(1);
  });

  it("enforces optimistic concurrency", async () => {
    const db = createDatabase({ nodeId: "n" });
    const first = await db.put("c", "1", { n: 1 });
    await db.put("c", "1", { n: 2 });

    await expect(
      db.put("c", "1", { n: 3 }, { expectedVersion: first.meta.version }),
    ).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
  });
});
