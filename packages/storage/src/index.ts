/**
 * IdealTree Storage Engine
 *
 * Content-addressed blob store with pluggable backends.
 * Blobs are addressed by SHA-256 hash and can be referenced by logical keys.
 */

import {
  Emitter,
  IdealTreeError,
  hashBytes,
  type ContentHash,
  type EventMap,
} from "@idealtree/core";

export interface StoredBlob {
  readonly hash: ContentHash;
  readonly size: number;
  readonly createdAt: number;
  readonly data: Uint8Array;
}

export interface BlobStat {
  readonly hash: ContentHash;
  readonly size: number;
  readonly createdAt: number;
}

export interface StorageBackend {
  put(hash: ContentHash, data: Uint8Array): Promise<void>;
  get(hash: ContentHash): Promise<Uint8Array | null>;
  has(hash: ContentHash): Promise<boolean>;
  delete(hash: ContentHash): Promise<boolean>;
  list(): Promise<ContentHash[]>;
  clear(): Promise<void>;
}

export interface StorageEvents extends EventMap {
  put: { hash: ContentHash; size: number };
  delete: { hash: ContentHash };
  clear: undefined;
}

export interface StorageEngineOptions {
  /** Optional backend; defaults to in-memory. */
  backend?: StorageBackend;
  /** Max bytes accepted for a single put. Default: 16 MiB. */
  maxBlobSize?: number;
}

/** In-memory storage backend — suitable for tests and ephemeral nodes. */
export class MemoryBackend implements StorageBackend {
  private readonly blobs = new Map<ContentHash, Uint8Array>();

  async put(hash: ContentHash, data: Uint8Array): Promise<void> {
    this.blobs.set(hash, data);
  }

  async get(hash: ContentHash): Promise<Uint8Array | null> {
    const data = this.blobs.get(hash);
    return data ? new Uint8Array(data) : null;
  }

  async has(hash: ContentHash): Promise<boolean> {
    return this.blobs.has(hash);
  }

  async delete(hash: ContentHash): Promise<boolean> {
    return this.blobs.delete(hash);
  }

  async list(): Promise<ContentHash[]> {
    return [...this.blobs.keys()];
  }

  async clear(): Promise<void> {
    this.blobs.clear();
  }
}

/**
 * Content-addressed storage engine.
 *
 * `put` returns the content hash. Identical payloads share storage.
 * Logical key mapping (`putKey` / `getKey`) sits on top for app-friendly access.
 */
export class StorageEngine extends Emitter<StorageEvents> {
  private readonly backend: StorageBackend;
  private readonly maxBlobSize: number;
  private readonly keys = new Map<string, ContentHash>();
  private readonly meta = new Map<ContentHash, { size: number; createdAt: number }>();

  constructor(options: StorageEngineOptions = {}) {
    super();
    this.backend = options.backend ?? new MemoryBackend();
    this.maxBlobSize = options.maxBlobSize ?? 16 * 1024 * 1024;
  }

  async put(data: Uint8Array | string): Promise<ContentHash> {
    const bytes =
      typeof data === "string" ? new TextEncoder().encode(data) : data;

    if (bytes.byteLength > this.maxBlobSize) {
      throw new IdealTreeError(
        "BLOB_TOO_LARGE",
        `Blob size ${bytes.byteLength} exceeds limit ${this.maxBlobSize}`,
      );
    }

    const hash = await hashBytes(bytes);
    const exists = await this.backend.has(hash);
    if (!exists) {
      await this.backend.put(hash, bytes);
      this.meta.set(hash, { size: bytes.byteLength, createdAt: Date.now() });
    }

    this.emit("put", { hash, size: bytes.byteLength });
    return hash;
  }

  async get(hash: ContentHash): Promise<Uint8Array | null> {
    return this.backend.get(hash);
  }

  async getText(hash: ContentHash): Promise<string | null> {
    const data = await this.get(hash);
    return data ? new TextDecoder().decode(data) : null;
  }

  async has(hash: ContentHash): Promise<boolean> {
    return this.backend.has(hash);
  }

  async delete(hash: ContentHash): Promise<boolean> {
    const deleted = await this.backend.delete(hash);
    if (deleted) {
      this.meta.delete(hash);
      for (const [key, value] of this.keys) {
        if (value === hash) this.keys.delete(key);
      }
      this.emit("delete", { hash });
    }
    return deleted;
  }

  async putKey(key: string, data: Uint8Array | string): Promise<ContentHash> {
    const hash = await this.put(data);
    this.keys.set(key, hash);
    return hash;
  }

  async getKey(key: string): Promise<Uint8Array | null> {
    const hash = this.keys.get(key);
    if (!hash) return null;
    return this.get(hash);
  }

  async getKeyText(key: string): Promise<string | null> {
    const data = await this.getKey(key);
    return data ? new TextDecoder().decode(data) : null;
  }

  resolveKey(key: string): ContentHash | null {
    return this.keys.get(key) ?? null;
  }

  listKeys(): string[] {
    return [...this.keys.keys()];
  }

  async list(): Promise<ContentHash[]> {
    return this.backend.list();
  }

  async stat(hash: ContentHash): Promise<BlobStat | null> {
    const cached = this.meta.get(hash);
    if (cached) {
      return { hash, size: cached.size, createdAt: cached.createdAt };
    }
    const data = await this.backend.get(hash);
    if (!data) return null;
    const info = { size: data.byteLength, createdAt: Date.now() };
    this.meta.set(hash, info);
    return { hash, ...info };
  }

  async clear(): Promise<void> {
    await this.backend.clear();
    this.keys.clear();
    this.meta.clear();
    this.emit("clear", undefined);
  }
}

export function createStorage(options?: StorageEngineOptions): StorageEngine {
  return new StorageEngine(options);
}
