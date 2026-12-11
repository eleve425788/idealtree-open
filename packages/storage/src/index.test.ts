import { describe, expect, it } from "vitest";
import { createStorage, MemoryBackend } from "./index.js";

describe("@idealtree/storage", () => {
  it("stores content-addressed blobs and deduplicates", async () => {
    const storage = createStorage();
    const h1 = await storage.put("hello edge");
    const h2 = await storage.put("hello edge");
    expect(h1).toBe(h2);

    const text = await storage.getText(h1);
    expect(text).toBe("hello edge");
    expect(await storage.has(h1)).toBe(true);
  });

  it("supports logical key mapping", async () => {
    const storage = createStorage({ backend: new MemoryBackend() });
    const hash = await storage.putKey("config/app", '{"mode":"offline"}');
    expect(storage.resolveKey("config/app")).toBe(hash);
    expect(await storage.getKeyText("config/app")).toBe('{"mode":"offline"}');
    expect(storage.listKeys()).toEqual(["config/app"]);
  });

  it("rejects oversized blobs", async () => {
    const storage = createStorage({ maxBlobSize: 8 });
    await expect(storage.put("this is too long")).rejects.toMatchObject({
      code: "BLOB_TOO_LARGE",
    });
  });

  it("deletes blobs and clears key map", async () => {
    const storage = createStorage();
    const hash = await storage.putKey("tmp", "x");
    expect(await storage.delete(hash)).toBe(true);
    expect(await storage.has(hash)).toBe(false);
    expect(storage.resolveKey("tmp")).toBeNull();
  });
});
