/**
 * IdealTree Mesh Networking — Phase 3 scaffold.
 *
 * Future: peer discovery, encrypted transport, and gossip-based sync routing.
 */

import { Emitter, createNodeId, type EventMap, type NodeId } from "@idealtree/core";

export type PeerConnectionState = "disconnected" | "connecting" | "connected";

export interface MeshPeerInfo {
  readonly nodeId: NodeId;
  readonly address?: string;
  readonly state: PeerConnectionState;
}

export interface MeshEvents extends EventMap {
  peer: MeshPeerInfo;
  message: { from: NodeId; payload: Uint8Array };
}

export interface MeshNetworkOptions {
  nodeId?: NodeId;
}

/**
 * Placeholder mesh network. API surface is stable for early adopters;
 * transport implementation lands in Phase 3.
 */
export class MeshNetwork extends Emitter<MeshEvents> {
  readonly nodeId: NodeId;
  private readonly peers = new Map<NodeId, MeshPeerInfo>();

  constructor(options: MeshNetworkOptions = {}) {
    super();
    this.nodeId = options.nodeId ?? createNodeId("mesh");
  }

  listPeers(): MeshPeerInfo[] {
    return [...this.peers.values()];
  }

  /** Register a known peer (no transport yet). */
  announce(peer: Omit<MeshPeerInfo, "state"> & { state?: PeerConnectionState }): void {
    const info: MeshPeerInfo = {
      nodeId: peer.nodeId,
      address: peer.address,
      state: peer.state ?? "disconnected",
    };
    this.peers.set(info.nodeId, info);
    this.emit("peer", info);
  }

  async send(_to: NodeId, _payload: Uint8Array): Promise<void> {
    throw new Error(
      "Mesh transport is not implemented yet. Scheduled for Phase 3 (see Roadmap.md).",
    );
  }
}

export function createMeshNetwork(options?: MeshNetworkOptions): MeshNetwork {
  return new MeshNetwork(options);
}
