import { afterAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase } from "@idealtree/database";
import { createSyncEngine } from "@idealtree/sync";
import {
  CloudHub,
  DirectCloudAdapter,
  FileSystemCloudBackend,
  MemoryCloudBackend,
  createCloudHub,
  createHttpCloudAdapter,
} from "./index.js";

const hubs: CloudHub[] = [];

afterAll(async () => {
  await Promise.all(hubs.map((h) => h.close()));
});

describe("@idealtree/cloud", () => {
  it("syncs an edge node through an HTTP cloud hub", async () => {
    const hub = createCloudHub({ nodeId: "hub", token: "tok" });
    hubs.push(hub);
    const { url } = await hub.listen(0);

    const edge = createDatabase({ nodeId: "edge-1" });
    await edge.put("notes", "n1", { title: "cloud-bound" });

    const sync = createSyncEngine({ database: edge });
    sync.addPeer(createHttpCloudAdapter({ url, token: "tok", nodeId: "hub" }));
    await sync.sync();

    const stored = await hub.backend.getAll();
    expect(stored.some((d) => d.id === "n1")).toBe(true);

    const edge2 = createDatabase({ nodeId: "edge-2" });
    const sync2 = createSyncEngine({ database: edge2 });
    sync2.addPeer(createHttpCloudAdapter({ url, token: "tok", nodeId: "hub" }));
    await sync2.sync();

    expect((await edge2.get("notes", "n1"))?.data).toEqual({ title: "cloud-bound" });
    sync.dispose();
    sync2.dispose();
  });

  it("persists via filesystem backend", async () => {
    const dir = await mkdtemp(join(tmpdir(), "idealtree-cloud-"));
    try {
      const backend = new FileSystemCloudBackend(dir);
      const adapter = new DirectCloudAdapter(backend, "fs-cloud");
      const db = createDatabase({ nodeId: "n" });
      await db.put("c", "1", { ok: true });
      await adapter.push(await db.exportAll(true));
      const pulled = await adapter.pull();
      expect(pulled).toHaveLength(1);
      expect(pulled[0]?.data).toEqual({ ok: true });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("memory backend merges by updatedAt", async () => {
    const backend = new MemoryCloudBackend();
    await backend.putAll([
      {
        id: "1",
        collection: "c",
        data: { v: 1 },
        meta: { version: { a: 1 }, createdAt: 1, updatedAt: 1 },
      },
    ]);
    await backend.putAll([
      {
        id: "1",
        collection: "c",
        data: { v: 2 },
        meta: { version: { a: 2 }, createdAt: 1, updatedAt: 2 },
      },
    ]);
    const all = await backend.getAll();
    expect(all[0]?.data).toEqual({ v: 2 });
  });
});
