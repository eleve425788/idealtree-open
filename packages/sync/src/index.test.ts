import { describe, expect, it } from "vitest";
import { createDatabase } from "@idealtree/database";
import { createSyncEngine, LocalPeer, SyncEngine } from "./index.js";

describe("@idealtree/sync", () => {
  it("queues local mutations", async () => {
    const db = createDatabase({ nodeId: "a" });
    const sync = createSyncEngine({ database: db });

    await db.put("notes", "1", { text: "hello" });
    expect(sync.getQueueSize()).toBe(1);

    sync.dispose();
  });

  it("syncs two replicas to convergence", async () => {
    const dbA = createDatabase({ nodeId: "a" });
    const dbB = createDatabase({ nodeId: "b" });
    const syncA = createSyncEngine({ database: dbA });
    const syncB = createSyncEngine({ database: dbB });

    await dbA.put("notes", "n1", { text: "from A" });
    await dbB.put("notes", "n2", { text: "from B" });

    await SyncEngine.syncPair(syncA, syncB);

    // Second pass lets B receive A's docs after A pulled B
    syncA.addPeer(new LocalPeer(dbB));
    syncB.addPeer(new LocalPeer(dbA));
    await syncA.sync();
    await syncB.sync();

    expect((await dbA.get("notes", "n2"))?.data).toEqual({ text: "from B" });
    expect((await dbB.get("notes", "n1"))?.data).toEqual({ text: "from A" });

    syncA.dispose();
    syncB.dispose();
  });

  it("does not sync while offline", async () => {
    const db = createDatabase({ nodeId: "a" });
    const sync = createSyncEngine({ database: db });
    sync.addPeer(new LocalPeer(createDatabase({ nodeId: "b" })));
    sync.setOffline(true);

    const result = await sync.sync();
    expect(result.pushed).toBe(0);
    expect(sync.getStatus()).toBe("offline");
    sync.dispose();
  });
});
