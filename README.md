# IdealTree Open

> Build the next generation of edge infrastructure.

IdealTree Open is an open-source platform for building resilient, privacy-first, and offline-capable applications.

Instead of relying entirely on centralized cloud services, IdealTree Open enables applications to continue operating locally while synchronizing intelligently whenever connectivity is available.

---

## Status

**v0.2.0 preview — developer prototype**

| Package | Description |
|---------|-------------|
| `@idealtree/core` | Shared types, vector clocks, hashing |
| `@idealtree/storage` | Content-addressed blob storage |
| `@idealtree/database` | Local-first document DB |
| `@idealtree/sync` | Offline queue + peer synchronization |
| `@idealtree/mesh` | **WebSocket mesh networking** |
| `@idealtree/ai` | Local demo inference and embeddings |
| `@idealtree/cloud` | **HTTP / filesystem cloud adapters** |
| `@idealtree/sdk` | Unified developer client |
| `@idealtree/dashboard` | **Admin dashboard** |

---

This preview is for local evaluation, not production deployment.

## Quick start

Requires Node.js 20+ and pnpm 9.15.0.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm --filter @idealtree/example-offline-notes start
```

The offline-notes demo simulates two devices in one process. It checks that notes stay local before synchronization and that both nodes receive each other's notes after reconnecting. It does not require credentials, a cloud account, or two physical devices.

### SDK

```ts
import { createIdealTree, createCloudHub } from "@idealtree/sdk";

const edge = createIdealTree({ nodeId: "device-1" });
await edge.put("notes", "1", { title: "Works offline" });

// Mesh
const addr = await edge.listenMesh();
// another node: await peer.connectMesh(addr);

// Cloud hub
const hub = createCloudHub();
const { url } = await hub.listen(8788);
edge.connectCloud({ url });
await edge.synchronize();

// Edge AI (local, no cloud calls)
const answer = await edge.ai!.infer({
  modelId: "edge-qa",
  prompt: "What stays local?",
  context: "Documents and inference run on-device. Sync is optional.",
});
```

### Admin dashboard

```bash
pnpm --filter @idealtree/dashboard start
# open http://127.0.0.1:8787
```

### Demos

```bash
pnpm --filter @idealtree/example-offline-notes start
pnpm --filter @idealtree/example-mesh-cloud-ai start
```

---

## Repository layout

```
packages/
  core/ storage/ database/ sync/ mesh/ ai/ cloud/ sdk/
apps/
  dashboard/
examples/
  offline-notes/
  mesh-cloud-ai/
```

---

## Roadmap

- [x] Core Storage Engine
- [x] Synchronization Engine
- [x] Local Database
- [x] Developer SDK
- [x] Edge AI Runtime
- [x] Mesh Networking
- [x] Hybrid Cloud Adapters
- [x] Administration Dashboard
- [ ] First Stable Release v1.0

See [Roadmap.md](./Roadmap.md) and [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## License

Apache License 2.0
