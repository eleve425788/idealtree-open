# Architecture

IdealTree Open is built as a modular edge infrastructure platform.

## Core modules

| Module | Package | Role |
|--------|---------|------|
| Storage Engine | `@idealtree/storage` | Content-addressed blobs + logical keys |
| Local Database | `@idealtree/database` | Versioned documents with vector clocks |
| Synchronization Engine | `@idealtree/sync` | Offline mutation queue + peer exchange |
| Mesh Networking | `@idealtree/mesh` | Peer discovery & transport (Phase 3) |
| Edge AI Runtime | `@idealtree/ai` | Local inference (Phase 3) |
| Hybrid Cloud Sync | — | Planned |
| Dashboard | — | Planned |
| SDK | `@idealtree/sdk` | Unified client API |

Each component can be used independently or together as a complete platform.

## Data flow

```
App / SDK
   │
   ▼
LocalDatabase ──persist──► StorageEngine
   │
   ▼
SyncEngine ◄──► SyncPeer (another node / mesh / cloud)
```

## Conflict handling

Documents carry **vector clocks**. On sync:

1. Happens-before → take the newer version
2. Equal clocks → idempotent merge
3. Concurrent edits → last-write-wins by `updatedAt`, with deterministic tie-break

## Design principles

- **Local-first** — reads and writes never require the network
- **Modular** — swap or omit packages without breaking the rest
- **Observable** — engines emit typed events for status and mutations
- **Typed** — first-class TypeScript throughout
