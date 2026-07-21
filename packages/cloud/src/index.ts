/**
 * IdealTree Hybrid Cloud Sync
 *
 * Adapters that implement SyncPeer against remote HTTP endpoints or
 * local filesystem mirrors — for hybrid edge ↔ cloud synchronization.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  Emitter,
  IdealTreeError,
  createNodeId,
  stableStringify,
  type EventMap,
  type NodeId,
} from "@idealtree/core";
import type { DocumentRecord } from "@idealtree/database";
import type { SyncPeer } from "@idealtree/sync";

export interface CloudBackend {
  getAll(): Promise<DocumentRecord[]>;
  putAll(records: DocumentRecord[]): Promise<void>;
  clear(): Promise<void>;
}

export interface CloudEvents extends EventMap {
  push: { count: number };
  pull: { count: number };
  listening: { port: number; host: string };
}

/** In-memory cloud store — useful for tests and ephemeral hubs. */
export class MemoryCloudBackend implements CloudBackend {
  private readonly docs = new Map<string, DocumentRecord>();

  async getAll(): Promise<DocumentRecord[]> {
    return [...this.docs.values()];
  }

  async putAll(records: DocumentRecord[]): Promise<void> {
    for (const record of records) {
      const key = `${record.collection}/${record.id}`;
      const existing = this.docs.get(key);
      if (!existing || record.meta.updatedAt >= existing.meta.updatedAt) {
        this.docs.set(key, record);
      }
    }
  }

  async clear(): Promise<void> {
    this.docs.clear();
  }
}

/** Persist cloud snapshots as JSON files under a directory. */
export class FileSystemCloudBackend implements CloudBackend {
  constructor(private readonly rootDir: string) {}

  private async ensure(): Promise<void> {
    await mkdir(this.rootDir, { recursive: true });
  }

  async getAll(): Promise<DocumentRecord[]> {
    await this.ensure();
    const files = await readdir(this.rootDir);
    const out: DocumentRecord[] = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const raw = await readFile(join(this.rootDir, file), "utf8");
      out.push(JSON.parse(raw) as DocumentRecord);
    }
    return out;
  }

  async putAll(records: DocumentRecord[]): Promise<void> {
    await this.ensure();
    for (const record of records) {
      const safe = `${record.collection}__${record.id}`.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = join(this.rootDir, `${safe}.json`);
      let next = record;
      try {
        const existing = JSON.parse(await readFile(path, "utf8")) as DocumentRecord;
        if (existing.meta.updatedAt > record.meta.updatedAt) next = existing;
      } catch {
        // new file
      }
      await writeFile(path, stableStringify(next), "utf8");
    }
  }

  async clear(): Promise<void> {
    await this.ensure();
    const files = await readdir(this.rootDir);
    const { unlink } = await import("node:fs/promises");
    await Promise.all(
      files.filter((f) => f.endsWith(".json")).map((f) => unlink(join(this.rootDir, f))),
    );
  }
}

export interface CloudHubOptions {
  nodeId?: NodeId;
  backend?: CloudBackend;
  host?: string;
  port?: number;
  /** Optional bearer token for simple auth. */
  token?: string;
}

/**
 * HTTP cloud hub — edge nodes push/pull document snapshots via REST.
 *
 * Routes:
 * - GET  /health
 * - GET  /v1/documents
 * - POST /v1/documents   body: DocumentRecord[]
 * - DELETE /v1/documents
 */
export class CloudHub extends Emitter<CloudEvents> {
  readonly nodeId: NodeId;
  readonly backend: CloudBackend;
  private readonly host: string;
  private readonly preferredPort: number;
  private readonly token?: string;
  private server?: Server;
  private listeningPort?: number;

  constructor(options: CloudHubOptions = {}) {
    super();
    this.nodeId = options.nodeId ?? createNodeId("cloud");
    this.backend = options.backend ?? new MemoryCloudBackend();
    this.host = options.host ?? "127.0.0.1";
    this.preferredPort = options.port ?? 0;
    this.token = options.token;
  }

  getUrl(): string | null {
    if (this.listeningPort == null) return null;
    return `http://${this.host}:${this.listeningPort}`;
  }

  async listen(port = this.preferredPort): Promise<{ host: string; port: number; url: string }> {
    if (this.server) {
      return {
        host: this.host,
        port: this.listeningPort!,
        url: this.getUrl()!,
      };
    }

    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(port, this.host, () => resolve());
    });

    const addr = this.server.address();
    if (!addr || typeof addr === "string") {
      throw new IdealTreeError("CLOUD_BIND_FAILED", "Unable to determine listen port");
    }
    this.listeningPort = addr.port;
    this.emit("listening", { port: addr.port, host: this.host });
    return { host: this.host, port: addr.port, url: this.getUrl()! };
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      if (!this.server) return resolve();
      this.server.close((err) => (err ? reject(err) : resolve()));
    });
    this.server = undefined;
    this.listeningPort = undefined;
  }

  private authorize(req: IncomingMessage): boolean {
    if (!this.token) return true;
    const header = req.headers.authorization ?? "";
    return header === `Bearer ${this.token}`;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (req.url === "/health") {
        json(res, 200, { ok: true, nodeId: this.nodeId });
        return;
      }

      if (!this.authorize(req)) {
        json(res, 401, { error: "unauthorized" });
        return;
      }

      if (req.method === "GET" && req.url === "/v1/documents") {
        const docs = await this.backend.getAll();
        this.emit("pull", { count: docs.length });
        json(res, 200, docs);
        return;
      }

      if (req.method === "POST" && req.url === "/v1/documents") {
        const body = await readBody(req);
        const records = JSON.parse(body) as DocumentRecord[];
        if (!Array.isArray(records)) {
          json(res, 400, { error: "expected DocumentRecord[]" });
          return;
        }
        await this.backend.putAll(records);
        this.emit("push", { count: records.length });
        json(res, 200, { ok: true, accepted: records.length });
        return;
      }

      if (req.method === "DELETE" && req.url === "/v1/documents") {
        await this.backend.clear();
        json(res, 200, { ok: true });
        return;
      }

      json(res, 404, { error: "not found" });
    } catch (err) {
      json(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

export interface HttpCloudAdapterOptions {
  url: string;
  nodeId?: NodeId;
  token?: string;
  fetchImpl?: typeof fetch;
}

/** SyncPeer that talks to a CloudHub (or compatible) HTTP API. */
export class HttpCloudAdapter implements SyncPeer {
  readonly nodeId: NodeId;
  private readonly url: string;
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpCloudAdapterOptions) {
    this.url = options.url.replace(/\/$/, "");
    this.nodeId = options.nodeId ?? createNodeId("cloud-adapter");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async pull(): Promise<DocumentRecord[]> {
    const res = await this.fetchImpl(`${this.url}/v1/documents`, {
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new IdealTreeError("CLOUD_PULL_FAILED", `HTTP ${res.status}`);
    }
    return (await res.json()) as DocumentRecord[];
  }

  async push(records: DocumentRecord[]): Promise<void> {
    const res = await this.fetchImpl(`${this.url}/v1/documents`, {
      method: "POST",
      headers: { ...this.headers(), "content-type": "application/json" },
      body: JSON.stringify(records),
    });
    if (!res.ok) {
      throw new IdealTreeError("CLOUD_PUSH_FAILED", `HTTP ${res.status}`);
    }
  }

  private headers(): Record<string, string> {
    return this.token ? { authorization: `Bearer ${this.token}` } : {};
  }
}

/** SyncPeer backed directly by a CloudBackend (no HTTP). */
export class DirectCloudAdapter implements SyncPeer {
  readonly nodeId: NodeId;

  constructor(
    private readonly backend: CloudBackend,
    nodeId?: NodeId,
  ) {
    this.nodeId = nodeId ?? createNodeId("direct-cloud");
  }

  async pull(): Promise<DocumentRecord[]> {
    return this.backend.getAll();
  }

  async push(records: DocumentRecord[]): Promise<void> {
    await this.backend.putAll(records);
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function createCloudHub(options?: CloudHubOptions): CloudHub {
  return new CloudHub(options);
}

export function createHttpCloudAdapter(options: HttpCloudAdapterOptions): HttpCloudAdapter {
  return new HttpCloudAdapter(options);
}
