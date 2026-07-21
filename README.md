# IdealTree Open

> Build the next generation of edge infrastructure.

IdealTree Open is an open-source platform for building resilient, privacy-first, and offline-capable applications.

Instead of relying entirely on centralized cloud services, IdealTree Open enables applications to continue operating locally while synchronizing intelligently whenever connectivity is available.

---

## Vision

Our mission is to make edge computing accessible to every developer.

IdealTree Open combines distributed storage, local AI, secure networking, and offline-first synchronization into a single modular platform.

---

## Core Features

- Distributed Storage
- Offline-First Synchronization
- Local Database Replication
- Edge AI Runtime
- Secure Mesh Networking
- Hybrid Cloud Synchronization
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

## Project Status

🚧 Early Development — **v0.2.0** (secondary branch)

This project is currently under active development. The v0.2 core platform (storage, database, sync, CLI) is built on the `cursor/initial-core-platform-18a8` branch and is not yet merged to `main`.

---

## Getting Started

### Prerequisites

- Rust 1.85+ (stable)

### Build

```bash
cargo build --release
```

### Run tests

```bash
cargo test
```

### Initialize a node

```bash
cargo run -p idealtree-cli -- init --data-dir ./my-node
```

### CLI examples

```bash
# Store a blob
cargo run -p idealtree-cli -- storage put avatar.png --file ./avatar.png --data-dir ./my-node

# Put a database record
cargo run -p idealtree-cli -- db put users alice '{"name":"Alice"}' --data-dir ./my-node

# Export sync batch
cargo run -p idealtree-cli -- sync export --output ./sync-batch.json --data-dir ./my-node
```

---

## Roadmap

- Initial Architecture
- Core Storage Engine
- Synchronization Engine
- Edge AI Runtime
- Mesh Networking
- Developer SDK
- Administration Dashboard
- First Stable Release

---

## Contributing

We welcome contributions from developers around the world.

Please read our CONTRIBUTING.md before opening issues or pull requests.

---

## License

Apache License 2.0
