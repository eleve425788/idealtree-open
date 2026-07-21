/**
 * IdealTree Open Developer SDK
 *
 * Unified entry point for storage, database, sync, mesh, cloud, and edge AI.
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
import {
  MeshNetwork,
  createMeshNetwork,
  type MeshNetworkOptions,
} from "@idealtree/mesh";
import {
  createEdgeAI,
  type EdgeAIRuntime,
  type EdgeAIRuntimeOptions,
} from "@idealtree/ai";
import {
  HttpCloudAdapter,
  createHttpCloudAdapter,
  type HttpCloudAdapterOptions,
} from "@idealtree/cloud";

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
export {
  MeshNetwork,
  createMeshNetwork,
} from "@idealtree/mesh";
export {
  createEdgeAI,
  EdgeAIRuntime,
} from "@idealtree/ai";
export {
  CloudHub,
  HttpCloudAdapter,
  DirectCloudAdapter,
  MemoryCloudBackend,
  FileSystemCloudBackend,
  createCloudHub,
  createHttpCloudAdapter,
} from "@idealtree/cloud";

export interface IdealTreeClientOptions {
  nodeId?: NodeId;
  storage?: StorageEngineOptions;
  mesh?: MeshNetworkOptions | false;
  ai?: EdgeAIRuntimeOptions | false;
}

export class IdealTreeClient {
  readonly nodeId: NodeId;
  readonly storage: StorageEngine;
  readonly database: LocalDatabase;
  readonly sync: SyncEngine;
  readonly mesh: MeshNetwork | null;
  readonly ai: EdgeAIRuntime | null;

  constructor(options: IdealTreeClientOptions = {}) {
    this.nodeId = options.nodeId ?? createNodeId("edge");
    this.storage = createStorage(options.storage);
    this.database = createDatabase({
      nodeId: this.nodeId,
      storage: this.storage,
    });
    this.sync = createSyncEngine({ database: this.database });

    this.mesh =
      options.mesh === false
        ? null
        : createMeshNetwork({
            nodeId: `${this.nodeId}-mesh`,
            ...(options.mesh ?? {}),
          });

    if (this.mesh) {
      this.mesh.setSyncHandlers({
        exportAll: () => this.database.exportAll(true),
        applyAll: async (records) => {
          for (const record of records) await this.database.applyRemote(record);
        },
      });
    }

    this.ai = options.ai === false ? null : createEdgeAI(options.ai);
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

  /** Connect this node to an HTTP cloud hub. */
  connectCloud(options: HttpCloudAdapterOptions): HttpCloudAdapter {
    const adapter = createHttpCloudAdapter(options);
    this.sync.addPeer(adapter);
    return adapter;
  }

  /** Dial a mesh peer by WebSocket address and register it for sync. */
  async connectMesh(address: string): Promise<NodeId> {
    if (!this.mesh) {
      throw new Error("Mesh is disabled on this client");
    }
    if (!this.mesh.getAddress()) {
      await this.mesh.listen();
    }
    const remoteId = await this.mesh.connect(address);
    this.sync.addPeer(this.mesh.asSyncPeer(remoteId));
    return remoteId;
  }

  async listenMesh(port = 0): Promise<string> {
    if (!this.mesh) {
      throw new Error("Mesh is disabled on this client");
    }
    const info = await this.mesh.listen(port);
    return `ws://${info.host}:${info.port}`;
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

  async syncNow(): Promise<SyncResult> {
    return this.synchronize();
  }

  async dispose(): Promise<void> {
    this.sync.dispose();
    if (this.mesh) await this.mesh.close();
  }
}

export function createIdealTree(options?: IdealTreeClientOptions): IdealTreeClient {
  return new IdealTreeClient(options);
}

export async function syncClients(
  a: IdealTreeClient,
  b: IdealTreeClient,
): Promise<[SyncResult, SyncResult]> {
  a.connect(b);
  b.connect(a);
  const ra = await a.synchronize();
  const rb = await b.synchronize();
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
