import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "@idealtree/database";
import { createMeshNetwork, type MeshNetwork } from "./index.js";

const meshes: MeshNetwork[] = [];

afterAll(async () => {
  await Promise.all(meshes.map((m) => m.close()));
});

describe("@idealtree/mesh", () => {
  it("connects two nodes over WebSocket and exchanges messages", async () => {
    const a = createMeshNetwork({ nodeId: "mesh-a", sharedSecret: "secret" });
    const b = createMeshNetwork({ nodeId: "mesh-b", sharedSecret: "secret" });
    meshes.push(a, b);

    const { port } = await a.listen(0);
    const remoteId = await b.connect(`ws://127.0.0.1:${port}`);
    expect(remoteId).toBe("mesh-a");

    const received = new Promise<unknown>((resolve) => {
      a.on("message", ({ payload }) => resolve(payload));
    });

    await b.send("mesh-a", { hello: "from-b" });
    await expect(received).resolves.toEqual({ hello: "from-b" });

    expect(a.listPeers().some((p) => p.nodeId === "mesh-b" && p.state === "connected")).toBe(
      true,
    );
  });

  it("syncs documents through mesh SyncPeer", async () => {
    const dbA = createDatabase({ nodeId: "a" });
    const dbB = createDatabase({ nodeId: "b" });
    await dbA.put("notes", "1", { text: "mesh-sync" });

    const meshA = createMeshNetwork({ nodeId: "ma" });
    const meshB = createMeshNetwork({ nodeId: "mb" });
    meshes.push(meshA, meshB);

    meshA.setSyncHandlers({
      exportAll: () => dbA.exportAll(true),
      applyAll: async (records) => {
        for (const r of records) await dbA.applyRemote(r);
      },
    });
    meshB.setSyncHandlers({
      exportAll: () => dbB.exportAll(true),
      applyAll: async (records) => {
        for (const r of records) await dbB.applyRemote(r);
      },
    });

    const { port } = await meshA.listen(0);
    await meshB.connect(`ws://127.0.0.1:${port}`);

    const peer = meshB.asSyncPeer("ma");
    await peer.push(await dbB.exportAll(true));
    const pulled = await peer.pull();
    for (const record of pulled) {
      await dbB.applyRemote(record);
    }

    expect((await dbB.get("notes", "1"))?.data).toEqual({ text: "mesh-sync" });
  });

  it("rejects bad shared secret", async () => {
    const a = createMeshNetwork({ nodeId: "sec-a", sharedSecret: "alpha" });
    const b = createMeshNetwork({ nodeId: "sec-b", sharedSecret: "beta" });
    meshes.push(a, b);
    const { port } = await a.listen(0);
    await expect(b.connect(`ws://127.0.0.1:${port}`)).rejects.toBeTruthy();
  });
});
