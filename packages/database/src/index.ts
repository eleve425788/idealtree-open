/**
 * IdealTree Local Database
 *
 * Offline-first document store. Each document carries a vector clock so the
 * sync engine can detect conflicts and merge replicas safely.
 */

import {
  Emitter,
  IdealTreeError,
  compareClocks,
  createNodeId,
  emptyClock,
  incrementClock,
  mergeClocks,
  now,
  stableStringify,
  type CollectionName,
  type DocumentId,
  type EventMap,
  type JsonValue,
  type NodeId,
  type VectorClock,
  type VersionedMeta,
} from "@idealtree/core";
import { StorageEngine, createStorage } from "@idealtree/storage";

export interface DocumentRecord<T extends JsonValue = JsonValue> {
  readonly id: DocumentId;
  readonly collection: CollectionName;
  readonly data: T;
  readonly meta: VersionedMeta;
}

export interface PutOptions {
  /** If set, write fails unless the current version matches (optimistic concurrency). */
  expectedVersion?: VectorClock;
}

export interface QueryOptions {
  /** Include soft-deleted documents. Default: false. */
  includeDeleted?: boolean;
  limit?: number;
  offset?: number;
}

export interface DatabaseEvents extends EventMap {
  put: { collection: CollectionName; id: DocumentId };
  delete: { collection: CollectionName; id: DocumentId };
  clear: { collection?: CollectionName };
}

export interface DatabaseOptions {
  nodeId?: NodeId;
  storage?: StorageEngine;
}

type CollectionStore = Map<DocumentId, DocumentRecord>;

export class LocalDatabase extends Emitter<DatabaseEvents> {
  readonly nodeId: NodeId;
  readonly storage: StorageEngine;
  private readonly collections = new Map<CollectionName, CollectionStore>();

  constructor(options: DatabaseOptions = {}) {
    super();
    this.nodeId = options.nodeId ?? createNodeId("db");
    this.storage = options.storage ?? createStorage();
  }

  collection(name: CollectionName): Collection {
    return new Collection(this, name);
  }

  async put<T extends JsonValue>(
    collection: CollectionName,
    id: DocumentId,
    data: T,
    options: PutOptions = {},
  ): Promise<DocumentRecord<T>> {
    const store = this.ensureCollection(collection);
    const existing = store.get(id);

    if (options.expectedVersion && existing) {
      const cmp = compareClocks(existing.meta.version, options.expectedVersion);
      if (cmp !== 0) {
        throw new IdealTreeError(
          "VERSION_CONFLICT",
          `Document ${collection}/${id} version mismatch`,
        );
      }
    }

    const baseClock = existing?.meta.version ?? emptyClock();
    const version = incrementClock(baseClock, this.nodeId);
    const createdAt = existing?.meta.createdAt ?? now();
    const record: DocumentRecord<T> = {
      id,
      collection,
      data,
      meta: {
        version,
        createdAt,
        updatedAt: now(),
        deleted: false,
      },
    };

    store.set(id, record as DocumentRecord);
    await this.persist(record as DocumentRecord);
    this.emit("put", { collection, id });
    return record;
  }

  async get<T extends JsonValue = JsonValue>(
    collection: CollectionName,
    id: DocumentId,
  ): Promise<DocumentRecord<T> | null> {
    const store = this.collections.get(collection);
    const record = store?.get(id);
    if (!record || record.meta.deleted) return null;
    return record as DocumentRecord<T>;
  }

  async getRaw<T extends JsonValue = JsonValue>(
    collection: CollectionName,
    id: DocumentId,
  ): Promise<DocumentRecord<T> | null> {
    const store = this.collections.get(collection);
    return (store?.get(id) as DocumentRecord<T> | undefined) ?? null;
  }

  async delete(collection: CollectionName, id: DocumentId): Promise<boolean> {
    const store = this.collections.get(collection);
    const existing = store?.get(id);
    if (!existing || existing.meta.deleted) return false;

    const record: DocumentRecord = {
      ...existing,
      meta: {
        version: incrementClock(existing.meta.version, this.nodeId),
        createdAt: existing.meta.createdAt,
        updatedAt: now(),
        deleted: true,
      },
    };

    store!.set(id, record);
    await this.persist(record);
    this.emit("delete", { collection, id });
    return true;
  }

  async query<T extends JsonValue = JsonValue>(
    collection: CollectionName,
    options: QueryOptions = {},
  ): Promise<DocumentRecord<T>[]> {
    const store = this.collections.get(collection);
    if (!store) return [];

    let docs = [...store.values()] as DocumentRecord<T>[];
    if (!options.includeDeleted) {
      docs = docs.filter((d) => !d.meta.deleted);
    }

    docs.sort((a, b) => a.id.localeCompare(b.id));

    const offset = options.offset ?? 0;
    const limit = options.limit ?? docs.length;
    return docs.slice(offset, offset + limit);
  }

  /**
   * Apply a remote (or local) record using vector-clock rules.
   * Returns the winning record after merge.
   */
  async applyRemote<T extends JsonValue>(
    remote: DocumentRecord<T>,
  ): Promise<DocumentRecord<T>> {
    const store = this.ensureCollection(remote.collection);
    const local = store.get(remote.id) as DocumentRecord<T> | undefined;

    if (!local) {
      store.set(remote.id, remote as DocumentRecord);
      await this.persist(remote as DocumentRecord);
      this.emit("put", { collection: remote.collection, id: remote.id });
      return remote;
    }

    const cmp = compareClocks(local.meta.version, remote.meta.version);

    if (cmp === 1) {
      // Local is newer — keep local, but absorb remote clock.
      const merged: DocumentRecord<T> = {
        ...local,
        meta: {
          ...local.meta,
          version: mergeClocks(local.meta.version, remote.meta.version),
        },
      };
      store.set(local.id, merged as DocumentRecord);
      await this.persist(merged as DocumentRecord);
      return merged;
    }

    if (cmp === -1 || cmp === 0) {
      const merged: DocumentRecord<T> = {
        ...remote,
        meta: {
          ...remote.meta,
          version: mergeClocks(local.meta.version, remote.meta.version),
          createdAt: Math.min(local.meta.createdAt, remote.meta.createdAt),
        },
      };
      store.set(remote.id, merged as DocumentRecord);
      await this.persist(merged as DocumentRecord);
      this.emit("put", { collection: remote.collection, id: remote.id });
      return merged;
    }

    // Concurrent edit — last-write-wins by updatedAt, then stable stringify.
    const preferRemote =
      remote.meta.updatedAt > local.meta.updatedAt ||
      (remote.meta.updatedAt === local.meta.updatedAt &&
        stableStringify(remote.data) > stableStringify(local.data));

    const winner = preferRemote ? remote : local;
    const merged: DocumentRecord<T> = {
      ...winner,
      meta: {
        ...winner.meta,
        version: mergeClocks(local.meta.version, remote.meta.version),
        createdAt: Math.min(local.meta.createdAt, remote.meta.createdAt),
        updatedAt: Math.max(local.meta.updatedAt, remote.meta.updatedAt),
      },
    };

    store.set(merged.id, merged as DocumentRecord);
    await this.persist(merged as DocumentRecord);
    this.emit("put", { collection: merged.collection, id: merged.id });
    return merged;
  }

  async exportAll(includeDeleted = true): Promise<DocumentRecord[]> {
    const out: DocumentRecord[] = [];
    for (const store of this.collections.values()) {
      for (const doc of store.values()) {
        if (includeDeleted || !doc.meta.deleted) out.push(doc);
      }
    }
    return out;
  }

  listCollections(): CollectionName[] {
    return [...this.collections.keys()].sort();
  }

  async clear(collection?: CollectionName): Promise<void> {
    if (collection) {
      this.collections.delete(collection);
    } else {
      this.collections.clear();
    }
    this.emit("clear", { collection });
  }

  private ensureCollection(name: CollectionName): CollectionStore {
    let store = this.collections.get(name);
    if (!store) {
      store = new Map();
      this.collections.set(name, store);
    }
    return store;
  }

  private async persist(record: DocumentRecord): Promise<void> {
    const key = `db/${record.collection}/${record.id}`;
    await this.storage.putKey(key, stableStringify(record));
  }
}

/** Fluent collection helper. */
export class Collection {
  constructor(
    private readonly db: LocalDatabase,
    readonly name: CollectionName,
  ) {}

  put<T extends JsonValue>(id: DocumentId, data: T, options?: PutOptions) {
    return this.db.put(this.name, id, data, options);
  }

  get<T extends JsonValue = JsonValue>(id: DocumentId) {
    return this.db.get<T>(this.name, id);
  }

  delete(id: DocumentId) {
    return this.db.delete(this.name, id);
  }

  query<T extends JsonValue = JsonValue>(options?: QueryOptions) {
    return this.db.query<T>(this.name, options);
  }
}

export function createDatabase(options?: DatabaseOptions): LocalDatabase {
  return new LocalDatabase(options);
}
