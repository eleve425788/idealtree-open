import { describe, expect, it } from "vitest";
import { createIdealTree, syncClients } from "./index.js";

describe("@idealtree/sdk", () => {
  it("provides a unified client API", async () => {
    const tree = createIdealTree({ nodeId: "edge-1" });
    const notes = tree.collection("notes");

    await notes.put("1", { title: "Resilient by design" });
    const doc = await tree.get<{ title: string }>("notes", "1");
    expect(doc?.data.title).toBe("Resilient by design");

    tree.dispose();
  });

  it("syncs two edge clients", async () => {
    const alpha = createIdealTree({ nodeId: "alpha" });
    const beta = createIdealTree({ nodeId: "beta" });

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

    alpha.dispose();
    beta.dispose();
  });

  it("keeps working while marked offline", async () => {
    const tree = createIdealTree({ nodeId: "lonely" });
    tree.setOffline(true);
    await tree.put("cache", "k1", { value: 42 });
    const result = await tree.synchronize();
    expect(result.pushed).toBe(0);
    expect((await tree.get("cache", "k1"))?.data).toEqual({ value: 42 });
    tree.dispose();
  });
});
