import { afterAll, describe, expect, it } from "vitest";
import { createDashboardContext, createDashboardServer } from "./server.js";

describe("@idealtree/dashboard", () => {
  const ctx = createDashboardContext();
  const dashboard = createDashboardServer(ctx, 0);
  let base = "";

  afterAll(async () => {
    await dashboard.close();
  });

  it("serves status and inference APIs", async () => {
    const info = await dashboard.listen(0);
    base = info.url;

    const statusRes = await fetch(`${base}/api/status`);
    expect(statusRes.ok).toBe(true);
    const status = (await statusRes.json()) as { nodeId: string; ai: { models: unknown[] } };
    expect(status.nodeId).toBe("dashboard-node");
    expect(status.ai.models.length).toBeGreaterThan(0);

    const inferRes = await fetch(`${base}/api/ai/infer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        modelId: "edge-intent",
        prompt: "connect mesh network peers",
      }),
    });
    const infer = (await inferRes.json()) as { text: string };
    expect(infer.text).toBe("mesh");

    const page = await fetch(`${base}/`);
    expect(page.ok).toBe(true);
    const html = await page.text();
    expect(html).toContain("IdealTree");
  });
});
