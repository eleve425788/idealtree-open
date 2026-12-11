import { afterAll, describe, expect, it } from "vitest";
import { createIdealTree, syncClients, createCloudHub } from "./index.js";

const clients: Array<{ dispose: () => Promise<void> }> = [];

afterAll(async () => {
  await Promise.all(clients.map((c) => c.dispose()));
});

describe("@idealtree/sdk", () => {
  it("provides a unified client API", async () => {
    const tree = createIdealTree({ nodeId: "edge-1", mesh: false });
    clients.push(tree);
    const notes = tree.collection("notes");
    await notes.put("1", { title: "Resilient by design" });
    const doc = await tree.get<{ title: string }>("notes", "1");
    expect(doc?.data.title).toBe("Resilient by design");
  });

  it("syncs two edge clients", async () => {
    const alpha = createIdealTree({ nodeId: "alpha", mesh: false, ai: false });
    const beta = createIdealTree({ nodeId: "beta", mesh: false, ai: false });
    clients.push(alpha, beta);

    await alpha.put("tasks", "t1", { title: "Ship storage", done: false });
    await beta.put("tasks", "t2", { title: "Ship sync", done: true });
    await syncClients(alpha, beta);

    expect((await alpha.get("tasks", "t2"))?.data).toEqual({
      title: "Ship sync",
      done: true,
    });
    expect((await beta.get("tasks", "t1"))?.data).toEqual({
      title: "Ship storage",
      done: false,
    });
  });

  it("runs local AI from the client", async () => {
    const tree = createIdealTree({ nodeId: "ai-edge", mesh: false });
    clients.push(tree);
    expect(tree.ai).not.toBeNull();
    const result = await tree.ai!.infer({
      modelId: "edge-sentiment",
      prompt: "great success and wonderful news",
    });
    expect(result.text).toBe("positive");
  });

  it("connects to a cloud hub", async () => {
    const hub = createCloudHub({ nodeId: "hub" });
    const { url } = await hub.listen(0);
    const tree = createIdealTree({ nodeId: "cloud-edge", mesh: false, ai: false });
    clients.push(tree);
    await tree.put("notes", "c1", { via: "cloud" });
    tree.connectCloud({ url, nodeId: "hub" });
    await tree.synchronize();
    const docs = await hub.backend.getAll();
    expect(docs.some((d) => d.id === "c1")).toBe(true);
    await hub.close();
  });
});
