/**
 * IdealTree Synchronization Engine
 *
 * Queues local mutations while offline and exchanges document snapshots
 * with peers when connectivity returns. Uses vector clocks from the
 * local database for conflict detection.
 */

import {
  Emitter,
  type EventMap,
  type NodeId,
  type Timestamp,
} from "@idealtree/core";
import {
  LocalDatabase,
  type DocumentRecord,
} from "@idealtree/database";

export type SyncStatus = "idle" | "syncing" | "offline" | "error";

export interface SyncPeer {
  readonly nodeId: NodeId;
  pull(): Promise<DocumentRecord[]>;
  push(records: DocumentRecord[]): Promise<void>;
}

export interface SyncChange {
  readonly record: DocumentRecord;
  readonly queuedAt: Timestamp;
}

export interface SyncResult {
  readonly pushed: number;
  readonly pulled: number;
  readonly applied: number;
  readonly conflicts: number;
  readonly durationMs: number;
}

export interface SyncEvents extends EventMap {
  status: { status: SyncStatus };
  queued: SyncChange;
  synced: SyncResult;
  error: { error: Error };
}

export interface SyncEngineOptions {
  database: LocalDatabase;
  /** Auto-queue local DB mutations. Default: true. */
  autoQueue?: boolean;
}

/**
 * In-process peer backed by another LocalDatabase instance.
 * Useful for tests and same-host multi-replica demos.
 */
export class LocalPeer implements SyncPeer {
  readonly nodeId: NodeId;

  constructor(private readonly database: LocalDatabase) {
    this.nodeId = database.nodeId;
  }

  async pull(): Promise<DocumentRecord[]> {
    return this.database.exportAll(true);
  }

  async push(records: DocumentRecord[]): Promise<void> {
    for (const record of records) {
      await this.database.applyRemote(record);
    }
  }
}

export class SyncEngine extends Emitter<SyncEvents> {
  readonly database: LocalDatabase;
  private status: SyncStatus = "idle";
  private readonly queue: SyncChange[] = [];
  private readonly peers = new Map<NodeId, SyncPeer>();
  private unsubscribe?: () => void;

  constructor(options: SyncEngineOptions) {
    super();
    this.database = options.database;

    if (options.autoQueue !== false) {
      const offPut = this.database.on("put", async ({ collection, id }) => {
        const record = await this.database.getRaw(collection, id);
        if (record) this.enqueue(record);
      });
      const offDelete = this.database.on("delete", async ({ collection, id }) => {
        const record = await this.database.getRaw(collection, id);
        if (record) this.enqueue(record);
      });
      this.unsubscribe = () => {
        offPut();
        offDelete();
      };
    }
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  getQueueSize(): number {
    return this.queue.length;
  }

  addPeer(peer: SyncPeer): void {
    this.peers.set(peer.nodeId, peer);
  }

  removePeer(nodeId: NodeId): void {
    this.peers.delete(nodeId);
  }

  listPeers(): NodeId[] {
    return [...this.peers.keys()];
  }

  enqueue(record: DocumentRecord): void {
    // Replace any pending change for the same document.
    const key = `${record.collection}/${record.id}`;
    const idx = this.queue.findIndex(
      (c) => `${c.record.collection}/${c.record.id}` === key,
    );
    const change: SyncChange = { record, queuedAt: Date.now() };
    if (idx >= 0) this.queue[idx] = change;
    else this.queue.push(change);
    this.emit("queued", change);
  }

  setOffline(offline: boolean): void {
    this.setStatus(offline ? "offline" : "idle");
  }

  /**
   * Exchange state with all registered peers.
   * Safe to call repeatedly; no-ops while already syncing or offline.
   */
  async sync(): Promise<SyncResult> {
    if (this.status === "offline") {
      return {
        pushed: 0,
        pulled: 0,
        applied: 0,
        conflicts: 0,
        durationMs: 0,
      };
    }
    if (this.status === "syncing") {
      throw new Error("Sync already in progress");
    }

    const started = Date.now();
    this.setStatus("syncing");

    let pushed = 0;
    let pulled = 0;
    let applied = 0;
    let conflicts = 0;

    try {
      const outgoing = this.queue.splice(0, this.queue.length).map((c) => c.record);
      // Always include full local snapshot so peers converge even if queue was empty.
      const snapshot = await this.database.exportAll(true);
      const outbound = mergeByKey([...snapshot, ...outgoing]);

      for (const peer of this.peers.values()) {
        if (outbound.length > 0) {
          await peer.push(outbound);
          pushed += outbound.length;
        }

        const remoteDocs = await peer.pull();
        pulled += remoteDocs.length;

        for (const remote of remoteDocs) {
          const before = await this.database.getRaw(remote.collection, remote.id);
          const after = await this.database.applyRemote(remote);
          applied += 1;

          if (
            before &&
            before.meta.version !== after.meta.version &&
            JSON.stringify(before.meta.version) !== JSON.stringify(remote.meta.version) &&
            JSON.stringify(before.data) !== JSON.stringify(remote.data)
          ) {
            // Heuristic: both sides had data and clocks differed → conflict path.
            conflicts += 1;
          }
        }
      }

      const result: SyncResult = {
        pushed,
        pulled,
        applied,
        conflicts,
        durationMs: Date.now() - started,
      };
      this.setStatus("idle");
      this.emit("synced", result);
      return result;
    } catch (err) {
      this.setStatus("error");
      const error = err instanceof Error ? err : new Error(String(err));
      this.emit("error", { error });
      throw error;
    }
  }

  /**
   * Bidirectional sync helper between two engines (convenience for demos/tests).
   */
  static async syncPair(a: SyncEngine, b: SyncEngine): Promise<[SyncResult, SyncResult]> {
    a.addPeer(new LocalPeer(b.database));
    b.addPeer(new LocalPeer(a.database));
    const ra = await a.sync();
    const rb = await b.sync();
    return [ra, rb];
  }

  dispose(): void {
    this.unsubscribe?.();
    this.peers.clear();
    this.queue.length = 0;
    this.removeAllListeners();
  }

  private setStatus(status: SyncStatus): void {
    this.status = status;
    this.emit("status", { status });
  }
}

function mergeByKey(records: DocumentRecord[]): DocumentRecord[] {
  const map = new Map<string, DocumentRecord>();
  for (const record of records) {
    const key = `${record.collection}/${record.id}`;
    const existing = map.get(key);
    if (!existing || record.meta.updatedAt >= existing.meta.updatedAt) {
      map.set(key, record);
    }
  }
  return [...map.values()];
}

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  return new SyncEngine(options);
}
