/**
 * Mesh + cloud + AI demo for IdealTree Open.
 */

import {
  createIdealTree,
  createCloudHub,
  createEdgeAI,
} from "@idealtree/sdk";

async function main(): Promise<void> {
  console.log("IdealTree Open — mesh / cloud / AI demo\n");

  const hub = createCloudHub({ nodeId: "hub" });
  const { url: cloudUrl } = await hub.listen(0);
  console.log("[cloud] hub at", cloudUrl);

  const alpha = createIdealTree({ nodeId: "alpha" });
  const beta = createIdealTree({ nodeId: "beta" });

  const alphaMesh = await alpha.listenMesh();
  console.log("[alpha] mesh listening", alphaMesh);
  await beta.listenMesh();
  await beta.connectMesh(alphaMesh);
  console.log("[beta] connected to alpha mesh");

  await alpha.put("sensors", "temp", { celsius: 21.5 });
  alpha.connectCloud({ url: cloudUrl, nodeId: "hub" });
  await alpha.synchronize();
  console.log("[alpha] synced via mesh peers + cloud");

  await beta.synchronize();
  console.log("[beta] sensor:", (await beta.get("sensors", "temp"))?.data);

  const ai = createEdgeAI();
  const summary = await ai.infer({
    modelId: "edge-summarizer",
    prompt:
      "Mesh networking links IdealTree nodes. Cloud hubs store hybrid snapshots. Edge AI runs privately on-device.",
  });
  console.log("[ai] summary:", summary.text);

  await alpha.dispose();
  await beta.dispose();
  await hub.close();
  console.log("\nDone.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
