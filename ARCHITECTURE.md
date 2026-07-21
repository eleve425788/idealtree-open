# Architecture

IdealTree Open is built as a modular edge infrastructure platform.

## v0.2 Core Platform (secondary branch)

The initial implementation lives on the `cursor/initial-core-platform-18a8` branch as a Rust workspace:

```
idealtree-open/
├── crates/
│   ├── idealtree-core/      # Shared types, node config, vector clocks
│   ├── idealtree-storage/   # Content-addressable blob storage
│   ├── idealtree-db/        # SQLite local database with change log
│   ├── idealtree-sync/      # Offline-first sync engine
│   └── idealtree-cli/       # Command-line interface
└── Cargo.toml               # Workspace root
```

### Data flow

1. **Storage** — Blobs are stored on the local filesystem with BLAKE3 content addressing.
2. **Database** — Records are stored in SQLite with an append-only change log.
3. **Sync** — Nodes export/import change batches; conflicts resolve via vector clocks with last-write-wins fallback.
4. **CLI** — `idealtree` commands wrap all modules for local development and testing.

## Planned modules

- Mesh Networking
- Edge AI Runtime
- Hybrid Cloud Sync
- Dashboard
- SDK

Each component can be used independently or together as a complete platform.
