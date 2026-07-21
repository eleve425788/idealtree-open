/**
 * IdealTree Mesh Networking
 *
 * Real WebSocket mesh: listen, dial peers, exchange framed messages,
 * and expose a SyncPeer for the synchronization engine.
 */

import { createServer, type Server as HttpServer, type IncomingMessage } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import {
  Emitter,
  IdealTreeError,
  createNodeId,
  type EventMap,
  type NodeId,
} from "@idealtree/core";
import type { DocumentRecord } from "@idealtree/database";
import type { SyncPeer } from "@idealtree/sync";

export type PeerConnectionState = "disconnected" | "connecting" | "connected";

export interface MeshPeerInfo {
  readonly nodeId: NodeId;
  readonly address?: string;
  readonly state: PeerConnectionState;
}

export interface MeshEvents extends EventMap {
  peer: MeshPeerInfo;
  message: { from: NodeId; type: string; payload: unknown };
  listening: { port: number; host: string };
  close: undefined;
}

export interface MeshNetworkOptions {
  nodeId?: NodeId;
  /** Shared secret for HMAC handshake (optional but recommended). */
  sharedSecret?: string;
  host?: string;
  port?: number;
}

type WireMessage =
  | { type: "hello"; nodeId: NodeId; token?: string }
  | { type: "hello-ack"; nodeId: NodeId; peers: string[] }
  | { type: "gossip"; peers: Array<{ nodeId: NodeId; address: string }> }
  | { type: "data"; from: NodeId; channel: string; payload: unknown }
  | { type: "sync-push"; records: DocumentRecord[] }
  | { type: "sync-pull-req"; requestId: string }
  | { type: "sync-pull-res"; requestId: string; records: DocumentRecord[] };

interface PeerSocket {
  nodeId: NodeId;
  address?: string;
  socket: WebSocket;
  state: PeerConnectionState;
}

function encode(msg: WireMessage): string {
  return JSON.stringify(msg);
}

function decode(raw: WebSocket.RawData): WireMessage {
  const text = typeof raw === "string" ? raw : Buffer.from(raw as Buffer).toString("utf8");
  return JSON.parse(text) as WireMessage;
}

async function tokenFor(secret: string, nodeId: string): Promise<string> {
  const data = new TextEncoder().encode(`${secret}:${nodeId}`);
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
    return Buffer.from(digest).toString("hex").slice(0, 32);
  }
  // Fallback
  let h = 0;
  for (let i = 0; i < data.length; i++) h = (Math.imul(31, h) + data[i]!) | 0;
  return (h >>> 0).toString(16);
}

export class MeshNetwork extends Emitter<MeshEvents> {
  readonly nodeId: NodeId;
  private readonly sharedSecret?: string;
  private readonly host: string;
  private readonly preferredPort: number;
  private httpServer?: HttpServer;
  private wss?: WebSocketServer;
  private readonly peers = new Map<NodeId, PeerSocket>();
  private readonly knownAddresses = new Map<NodeId, string>();
  private readonly pendingPulls = new Map<
    string,
    { resolve: (records: DocumentRecord[]) => void; reject: (err: Error) => void }
  >();
  private documentProvider?: () => Promise<DocumentRecord[]>;
  private documentApplier?: (records: DocumentRecord[]) => Promise<void>;
  private listeningPort?: number;
  private closed = false;

  constructor(options: MeshNetworkOptions = {}) {
    super();
    this.nodeId = options.nodeId ?? createNodeId("mesh");
    this.sharedSecret = options.sharedSecret;
    this.host = options.host ?? "127.0.0.1";
    this.preferredPort = options.port ?? 0;
  }

  /** Provide local documents for mesh sync pull responses. */
  setSyncHandlers(handlers: {
    exportAll: () => Promise<DocumentRecord[]>;
    applyAll: (records: DocumentRecord[]) => Promise<void>;
  }): void {
    this.documentProvider = handlers.exportAll;
    this.documentApplier = handlers.applyAll;
  }

  getAddress(): string | null {
    if (this.listeningPort == null) return null;
    return `ws://${this.host}:${this.listeningPort}`;
  }

  listPeers(): MeshPeerInfo[] {
    return [...this.peers.values()].map((p) => ({
      nodeId: p.nodeId,
      address: p.address,
      state: p.state,
    }));
  }

  announce(peer: Omit<MeshPeerInfo, "state"> & { state?: PeerConnectionState }): void {
    if (peer.address) this.knownAddresses.set(peer.nodeId, peer.address);
    const existing = this.peers.get(peer.nodeId);
    const info: MeshPeerInfo = {
      nodeId: peer.nodeId,
      address: peer.address ?? existing?.address,
      state: peer.state ?? existing?.state ?? "disconnected",
    };
    if (existing) {
      existing.address = info.address;
      existing.state = info.state;
    }
    this.emit("peer", info);
  }

  async listen(port = this.preferredPort): Promise<{ host: string; port: number }> {
    if (this.wss) {
      return { host: this.host, port: this.listeningPort! };
    }

    this.httpServer = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`IdealTree mesh node ${this.nodeId}`);
    });

    this.wss = new WebSocketServer({ server: this.httpServer });
    this.wss.on("connection", (socket, req) => {
      void this.handleIncoming(socket, req);
    });

    await new Promise<void>((resolve, reject) => {
      this.httpServer!.once("error", reject);
      this.httpServer!.listen(port, this.host, () => resolve());
    });

    const addr = this.httpServer.address();
    if (!addr || typeof addr === "string") {
      throw new IdealTreeError("MESH_BIND_FAILED", "Unable to determine listen port");
    }
    this.listeningPort = addr.port;
    this.emit("listening", { port: addr.port, host: this.host });
    return { host: this.host, port: addr.port };
  }

  async connect(address: string): Promise<NodeId> {
    if (this.closed) {
      throw new IdealTreeError("MESH_CLOSED", "Mesh network is closed");
    }

    const normalized = address.replace(/\/$/, "");
    const existing = [...this.peers.values()].find((p) => p.address === normalized);
    if (existing && existing.state === "connected") return existing.nodeId;

    const socket = new WebSocket(normalized);
    const nodeId = await new Promise<NodeId>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };

      const timer = setTimeout(() => {
        socket.close();
        finish(() =>
          reject(new IdealTreeError("MESH_CONNECT_TIMEOUT", `Timed out connecting to ${normalized}`)),
        );
      }, 10_000);

      socket.once("open", async () => {
        try {
          const hello: WireMessage = {
            type: "hello",
            nodeId: this.nodeId,
            token: this.sharedSecret
              ? await tokenFor(this.sharedSecret, this.nodeId)
              : undefined,
          };
          socket.send(encode(hello));
        } catch (err) {
          finish(() => reject(err));
        }
      });

      socket.once("message", (raw) => {
        try {
          const msg = decode(raw);
          if (msg.type !== "hello-ack") {
            throw new IdealTreeError("MESH_HANDSHAKE", "Expected hello-ack");
          }
          this.registerPeer(msg.nodeId, socket, normalized);
          this.gossipTo(msg.nodeId);
          finish(() => resolve(msg.nodeId));
        } catch (err) {
          finish(() => reject(err));
        }
      });

      socket.once("close", () => {
        finish(() =>
          reject(new IdealTreeError("MESH_HANDSHAKE", `Connection closed during handshake with ${normalized}`)),
        );
      });

      socket.once("error", (err) => {
        finish(() => reject(err));
      });
    });

    // Attach ongoing handlers after handshake
    this.attachSocketHandlers(nodeId, socket);
    return nodeId;
  }

  async send(to: NodeId, payload: Uint8Array | unknown, channel = "app"): Promise<void> {
    const peer = this.peers.get(to);
    if (!peer || peer.state !== "connected" || peer.socket.readyState !== WebSocket.OPEN) {
      throw new IdealTreeError("MESH_PEER_UNAVAILABLE", `Peer ${to} is not connected`);
    }
    const body =
      payload instanceof Uint8Array
        ? { encoding: "base64", data: Buffer.from(payload).toString("base64") }
        : payload;
    const msg: WireMessage = {
      type: "data",
      from: this.nodeId,
      channel,
      payload: body,
    };
    peer.socket.send(encode(msg));
  }

  async broadcast(payload: unknown, channel = "app"): Promise<number> {
    let sent = 0;
    for (const peer of this.peers.values()) {
      if (peer.state === "connected") {
        await this.send(peer.nodeId, payload, channel);
        sent += 1;
      }
    }
    return sent;
  }

  /** Push document records to a connected peer. */
  async pushRecords(to: NodeId, records: DocumentRecord[]): Promise<void> {
    const peer = this.requirePeer(to);
    peer.socket.send(encode({ type: "sync-push", records }));
  }

  /** Pull document records from a connected peer. */
  async pullRecords(from: NodeId): Promise<DocumentRecord[]> {
    const peer = this.requirePeer(from);
    const requestId = createNodeId("pull");
    const result = new Promise<DocumentRecord[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPulls.delete(requestId);
        reject(new IdealTreeError("MESH_PULL_TIMEOUT", `Pull from ${from} timed out`));
      }, 15_000);
      this.pendingPulls.set(requestId, {
        resolve: (records) => {
          clearTimeout(timer);
          resolve(records);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
    peer.socket.send(encode({ type: "sync-pull-req", requestId }));
    return result;
  }

  /** Create a SyncPeer backed by a mesh connection. */
  asSyncPeer(remoteNodeId: NodeId): SyncPeer {
    const mesh = this;
    return {
      nodeId: remoteNodeId,
      async pull() {
        return mesh.pullRecords(remoteNodeId);
      },
      async push(records) {
        await mesh.pushRecords(remoteNodeId, records);
      },
    };
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const [, pending] of this.pendingPulls) {
      pending.reject(new IdealTreeError("MESH_CLOSED", "Mesh closed"));
    }
    this.pendingPulls.clear();
    for (const peer of this.peers.values()) {
      peer.socket.close();
    }
    this.peers.clear();
    await new Promise<void>((resolve) => {
      if (!this.wss) return resolve();
      this.wss.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      if (!this.httpServer) return resolve();
      this.httpServer.close(() => resolve());
    });
    this.wss = undefined;
    this.httpServer = undefined;
    this.listeningPort = undefined;
    this.emit("close", undefined);
  }

  private requirePeer(nodeId: NodeId): PeerSocket {
    const peer = this.peers.get(nodeId);
    if (!peer || peer.state !== "connected") {
      throw new IdealTreeError("MESH_PEER_UNAVAILABLE", `Peer ${nodeId} is not connected`);
    }
    return peer;
  }

  private registerPeer(nodeId: NodeId, socket: WebSocket, address?: string): void {
    const peer: PeerSocket = {
      nodeId,
      address,
      socket,
      state: "connected",
    };
    this.peers.set(nodeId, peer);
    if (address) this.knownAddresses.set(nodeId, address);
    this.emit("peer", { nodeId, address, state: "connected" });
  }

  private async handleIncoming(socket: WebSocket, _req: IncomingMessage): Promise<void> {
    socket.once("message", async (raw) => {
      try {
        const msg = decode(raw);
        if (msg.type !== "hello") {
          socket.close();
          return;
        }
        if (this.sharedSecret) {
          const expected = await tokenFor(this.sharedSecret, msg.nodeId);
          if (msg.token !== expected) {
            socket.close();
            return;
          }
        }
        if (msg.nodeId === this.nodeId) {
          socket.close();
          return;
        }
        this.registerPeer(msg.nodeId, socket);
        const ack: WireMessage = {
          type: "hello-ack",
          nodeId: this.nodeId,
          peers: [...this.knownAddresses.entries()].map(
            ([id, addr]) => `${id}|${addr}`,
          ),
        };
        socket.send(encode(ack));
        this.attachSocketHandlers(msg.nodeId, socket);
        this.gossipTo(msg.nodeId);
      } catch {
        socket.close();
      }
    });
  }

  private attachSocketHandlers(nodeId: NodeId, socket: WebSocket): void {
    socket.on("message", (raw) => {
      void this.onMessage(nodeId, raw);
    });
    socket.on("close", () => {
      const peer = this.peers.get(nodeId);
      if (peer) {
        peer.state = "disconnected";
        this.peers.delete(nodeId);
        this.emit("peer", {
          nodeId,
          address: peer.address,
          state: "disconnected",
        });
      }
    });
  }

  private async onMessage(from: NodeId, raw: WebSocket.RawData): Promise<void> {
    const msg = decode(raw);
    switch (msg.type) {
      case "data": {
        this.emit("message", { from, type: msg.channel, payload: msg.payload });
        break;
      }
      case "gossip": {
        for (const peer of msg.peers) {
          if (peer.nodeId === this.nodeId) continue;
          this.knownAddresses.set(peer.nodeId, peer.address);
          this.announce({ nodeId: peer.nodeId, address: peer.address });
        }
        break;
      }
      case "sync-push": {
        if (this.documentApplier) {
          await this.documentApplier(msg.records);
        }
        this.emit("message", { from, type: "sync-push", payload: msg.records });
        break;
      }
      case "sync-pull-req": {
        const records = this.documentProvider ? await this.documentProvider() : [];
        const peer = this.peers.get(from);
        peer?.socket.send(
          encode({ type: "sync-pull-res", requestId: msg.requestId, records }),
        );
        break;
      }
      case "sync-pull-res": {
        const pending = this.pendingPulls.get(msg.requestId);
        if (pending) {
          this.pendingPulls.delete(msg.requestId);
          pending.resolve(msg.records);
        }
        break;
      }
      default:
        break;
    }
  }

  private gossipTo(nodeId: NodeId): void {
    const peer = this.peers.get(nodeId);
    if (!peer) return;
    const selfAddress = this.getAddress();
    const peers = [...this.knownAddresses.entries()]
      .filter(([id]) => id !== nodeId)
      .map(([id, address]) => ({ nodeId: id, address }));
    if (selfAddress) {
      peers.push({ nodeId: this.nodeId, address: selfAddress });
    }
    if (peers.length === 0) return;
    peer.socket.send(encode({ type: "gossip", peers }));
  }
}

export function createMeshNetwork(options?: MeshNetworkOptions): MeshNetwork {
  return new MeshNetwork(options);
}
