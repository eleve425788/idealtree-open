import { describe, expect, it } from "vitest";
import { createEdgeAI } from "./index.js";

describe("@idealtree/ai", () => {
  it("registers model metadata", () => {
    const ai = createEdgeAI();
    ai.registerModel("tiny-llama", "TinyLlama");
    expect(ai.listModels()).toEqual([
      { id: "tiny-llama", name: "TinyLlama", loaded: false },
    ]);
  });

  it("surfaces not-implemented for inference", async () => {
    const ai = createEdgeAI();
    await expect(ai.infer({ prompt: "hi" })).rejects.toMatchObject({
      code: "NOT_IMPLEMENTED",
    });
  });
});
