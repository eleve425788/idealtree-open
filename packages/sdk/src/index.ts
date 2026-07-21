/**
 * IdealTree Open Developer SDK
 *
 * One client to wire storage, local database, and sync for edge apps.
 */

import { createNodeId, type JsonValue, type NodeId } from "@idealtree/core";
import {
  StorageEngine,
  createStorage,
  type StorageEngineOptions,
} from "@idealtree/storage";
import {
  LocalDatabase,
  createDatabase,
  type Collection,
  type DocumentRecord,
} from "@idealtree/database";
import {
  SyncEngine,
  createSyncEngine,
  LocalPeer,
  type SyncPeer,
  type SyncResult,
} from "@idealtree/sync";

// Re-export core building blocks for consumers.
export * from "@idealtree/core";
export {
  StorageEngine,
  MemoryBackend,
  createStorage,
} from "@idealtree/storage";
export {
  LocalDatabase,
  Collection,
  createDatabase,
} from "@idealtree/database";
export type { DocumentRecord, QueryOptions, PutOptions } from "@idealtree/database";
export {
  SyncEngine,
  LocalPeer,
  createSyncEngine,
} from "@idealtree/sync";
export type { SyncPeer, SyncResult, SyncStatus } from "@idealtree/sync";

export interface IdealTreeClientOptions {
  nodeId?: NodeId;
  storage?: StorageEngineOptions;
}

/**
 * High-level IdealTree client.
 *
 * @example
 * ```ts
 * const tree = createIdealTree({ nodeId: "edge-1" });
 * const notes = tree.collection("notes");
 * await notes.put("1", { title: "Hello offline" });
 * await tree.sync();
 * ```
 */
export class IdealTreeClient {
  readonly nodeId: NodeId;
  readonly storage: StorageEngine;
  readonly database: LocalDatabase;
  readonly sync: SyncEngine;

  constructor(options: IdealTreeClientOptions = {}) {
    this.nodeId = options.nodeId ?? createNodeId("edge");
    this.storage = createStorage(options.storage);
    this.database = createDatabase({
      nodeId: this.nodeId,
      storage: this.storage,
    });
    this.sync = createSyncEngine({ database: this.database });
  }

  collection(name: string): Collection {
    return this.database.collection(name);
  }

  async put<T extends JsonValue>(
    collection: string,
    id: string,
    data: T,
  ): Promise<DocumentRecord<T>> {
    return this.database.put(collection, id, data);
  }

  async get<T extends JsonValue = JsonValue>(
    collection: string,
    id: string,
  ): Promise<DocumentRecord<T> | null> {
    return this.database.get<T>(collection, id);
  }

  async delete(collection: string, id: string): Promise<boolean> {
    return this.database.delete(collection, id);
  }

  connect(peer: SyncPeer | IdealTreeClient): void {
    if (peer instanceof IdealTreeClient) {
      this.sync.addPeer(new LocalPeer(peer.database));
      return;
    }
    this.sync.addPeer(peer);
  }

  disconnect(nodeId: NodeId): void {
    this.sync.removePeer(nodeId);
  }

  setOffline(offline: boolean): void {
    this.sync.setOffline(offline);
  }

  async synchronize(): Promise<SyncResult> {
    return this.sync.sync();
  }

  /** Alias for synchronize(). */
  async syncNow(): Promise<SyncResult> {
    return this.synchronize();
  }

  dispose(): void {
    this.sync.dispose();
  }
}

export function createIdealTree(options?: IdealTreeClientOptions): IdealTreeClient {
  return new IdealTreeClient(options);
}

/** Convenience: sync two IdealTree clients until both have exchanged state. */
export async function syncClients(
  a: IdealTreeClient,
  b: IdealTreeClient,
): Promise<[SyncResult, SyncResult]> {
  a.connect(b);
  b.connect(a);
  const ra = await a.synchronize();
  const rb = await b.synchronize();
  // Second round so each side absorbs what the other just received.
  const ra2 = await a.synchronize();
  const rb2 = await b.synchronize();
  return [
    {
      pushed: ra.pushed + ra2.pushed,
      pulled: ra.pulled + ra2.pulled,
      applied: ra.applied + ra2.applied,
      conflicts: ra.conflicts + ra2.conflicts,
      durationMs: ra.durationMs + ra2.durationMs,
    },
    {
      pushed: rb.pushed + rb2.pushed,
      pulled: rb.pulled + rb2.pulled,
      applied: rb.applied + rb2.applied,
      conflicts: rb.conflicts + rb2.conflicts,
      durationMs: rb.durationMs + rb2.durationMs,
    },
  ];
}
