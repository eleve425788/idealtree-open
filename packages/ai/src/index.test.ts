import { describe, expect, it } from "vitest";
import { createEdgeAI } from "./index.js";

describe("@idealtree/ai", () => {
  it("loads built-in models and summarizes text", async () => {
    const ai = createEdgeAI();
    expect(ai.listModels().length).toBeGreaterThanOrEqual(4);
    await ai.loadModel("edge-summarizer");

    const result = await ai.infer({
      prompt:
        "Edge computing keeps data local. Latency drops. Privacy improves. Sync happens when online.",
    });
    expect(result.modelId).toBe("edge-summarizer");
    expect(result.text.length).toBeGreaterThan(10);
    expect(result.tokensUsed).toBeGreaterThan(0);
  });

  it("classifies sentiment locally", async () => {
    const ai = createEdgeAI();
    const result = await ai.infer({
      modelId: "edge-sentiment",
      prompt: "This is a wonderful and amazing success",
    });
    expect(result.text).toBe("positive");
    expect(result.scores?.compound).toBeGreaterThan(0);
  });

  it("answers questions from local context", async () => {
    const ai = createEdgeAI();
    const result = await ai.infer({
      modelId: "edge-qa",
      prompt: "Where does IdealTree store data?",
      context:
        "IdealTree keeps documents in a local database. Mesh networking connects peers. Cloud adapters sync remotely.",
    });
    expect(result.text.toLowerCase()).toContain("local");
  });

  it("creates normalized embeddings and similarity", async () => {
    const ai = createEdgeAI();
    const a = await ai.embed("offline first sync engine");
    const b = await ai.embed("offline first sync engine");
    const c = await ai.embed("completely unrelated cooking recipe");
    expect(a.dimensions).toBe(64);
    expect(ai.similarity(a.vector, b.vector)).toBeGreaterThan(0.99);
    expect(ai.similarity(a.vector, c.vector)).toBeLessThan(ai.similarity(a.vector, b.vector));
  });
});
