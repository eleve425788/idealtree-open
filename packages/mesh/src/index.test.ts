import { describe, expect, it } from "vitest";
import { createMeshNetwork } from "./index.js";

describe("@idealtree/mesh", () => {
  it("tracks announced peers", () => {
    const mesh = createMeshNetwork({ nodeId: "m1" });
    mesh.announce({ nodeId: "m2", address: "local://m2" });
    expect(mesh.listPeers()).toHaveLength(1);
    expect(mesh.listPeers()[0]?.state).toBe("disconnected");
  });

  it("rejects send until transport exists", async () => {
    const mesh = createMeshNetwork();
    await expect(mesh.send("x", new Uint8Array([1]))).rejects.toThrow(/Phase 3/);
  });
});
