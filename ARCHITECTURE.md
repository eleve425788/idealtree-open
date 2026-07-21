# Architecture

IdealTree Open is built as a modular edge infrastructure platform.

## Core modules

| Module | Package | Role |
|--------|---------|------|
| Storage Engine | `@idealtree/storage` | Content-addressed blobs + logical keys |
| Local Database | `@idealtree/database` | Versioned documents with vector clocks |
| Synchronization Engine | `@idealtree/sync` | Offline mutation queue + peer exchange |
| Mesh Networking | `@idealtree/mesh` | WebSocket mesh, gossip, mesh SyncPeer |
| Edge AI Runtime | `@idealtree/ai` | On-device inference + embeddings |
| Hybrid Cloud Sync | `@idealtree/cloud` | HTTP hub + filesystem adapters |
| Dashboard | `@idealtree/dashboard` | Admin UI + control API |
| SDK | `@idealtree/sdk` | Unified client API |

Each component can be used independently or together as a complete platform.

## Data flow

```
App / SDK / Dashboard
   │
   ├─► LocalDatabase ──persist──► StorageEngine
   ├─► SyncEngine ◄──► LocalPeer | MeshSyncPeer | HttpCloudAdapter
   ├─► MeshNetwork (WebSocket listen/dial + gossip)
   └─► EdgeAIRuntime (local models)
```

## Mesh

- Nodes `listen()` on a TCP/WebSocket port and `connect(ws://host:port)`
- Optional shared-secret handshake (SHA-256 token)
- Gossip shares known peer addresses
- `asSyncPeer()` bridges mesh transport into the sync engine

## Cloud

- `CloudHub` exposes `GET/POST /v1/documents`
- `HttpCloudAdapter` implements `SyncPeer` over HTTP
- `FileSystemCloudBackend` mirrors snapshots to disk

## Edge AI

Built-in local models (no network calls):

- `edge-summarizer` — extractive summary
- `edge-sentiment` — lexicon sentiment
- `edge-qa` — context-grounded answers
- `edge-intent` — intent classification
- `edge-embedder` — hashing-trick embeddings

## Conflict handling

Documents carry **vector clocks**. Concurrent edits resolve with last-write-wins by `updatedAt`, then deterministic tie-break.
