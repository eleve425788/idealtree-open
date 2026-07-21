# IdealTree Open

> Build the next generation of edge infrastructure.

IdealTree Open is an open-source platform for building resilient, privacy-first, and offline-capable applications.

Instead of relying entirely on centralized cloud services, IdealTree Open enables applications to continue operating locally while synchronizing intelligently whenever connectivity is available.

---

## Vision

Our mission is to make edge computing accessible to every developer.

IdealTree Open combines distributed storage, local AI, secure networking, and offline-first synchronization into a single modular platform.

---

## Status

**v0.1.0 — Phase 2 in progress**

Working packages today:

| Package | Description |
|---------|-------------|
| `@idealtree/core` | Shared types, vector clocks, hashing |
| `@idealtree/storage` | Content-addressed blob storage |
| `@idealtree/database` | Local-first document DB with versioned records |
| `@idealtree/sync` | Offline queue + peer synchronization |
| `@idealtree/sdk` | Unified developer client |
| `@idealtree/mesh` | Mesh networking API scaffold (Phase 3) |
| `@idealtree/ai` | Edge AI runtime scaffold (Phase 3) |

---

## Quick start

```bash
pnpm install
pnpm build
pnpm test
```

Run the offline notes demo:

```bash
pnpm --filter @idealtree/example-offline-notes start
```

### SDK usage

```ts
import { createIdealTree, syncClients } from "@idealtree/sdk";

const edge = createIdealTree({ nodeId: "device-1" });
await edge.put("notes", "1", { title: "Works offline" });

// Later, when another node is reachable:
const peer = createIdealTree({ nodeId: "device-2" });
await syncClients(edge, peer);
```

---

## Core Features

- Distributed Storage
- Offline-First Synchronization
- Local Database Replication
- Edge AI Runtime *(scaffold)*
- Secure Mesh Networking *(scaffold)*
- Hybrid Cloud Synchronization *(planned)*
- Developer SDK
- Cross-platform APIs

---

## Why IdealTree Open?

Modern software depends heavily on centralized cloud infrastructure.

IdealTree Open introduces a different approach:

- Continue working without internet interruption
- Reduce latency by processing data locally
- Improve privacy through local-first architecture
- Synchronize automatically when connectivity returns
- Build applications that are resilient by design

---

## Repository layout

```
packages/
  core/       Shared primitives
  storage/    Content-addressed storage engine
  database/   Local document database
  sync/       Synchronization engine
  sdk/        Developer SDK
  mesh/       Mesh networking (Phase 3 scaffold)
  ai/         Edge AI runtime (Phase 3 scaffold)
examples/
  offline-notes/
```

---

## Roadmap

- [x] Initial Architecture
- [x] Core Storage Engine
- [x] Synchronization Engine
- [x] Local Database
- [ ] Edge AI Runtime
- [ ] Mesh Networking
- [x] Developer SDK (v0)
- [ ] Administration Dashboard
- [ ] First Stable Release

See [Roadmap.md](./Roadmap.md) for phase details.

---

## Contributing

We welcome contributions from developers around the world.

Please read [Contributing.md](./Contributing.md) before opening issues or pull requests.

---

## License

Apache License 2.0
