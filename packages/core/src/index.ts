/**
 * IdealTree Open — shared types and utilities.
 */

export type NodeId = string;
export type DocumentId = string;
export type CollectionName = string;
export type ContentHash = string;
export type Timestamp = number;

/** Logical clock used for conflict detection during sync. */
export interface VectorClock {
  readonly [nodeId: NodeId]: number;
}

export interface VersionedMeta {
  readonly version: VectorClock;
  readonly updatedAt: Timestamp;
  readonly createdAt: Timestamp;
  readonly deleted?: boolean;
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface EventMap {
  [event: string]: unknown;
}

export type EventHandler<T> = (payload: T) => void;

/** Minimal typed event emitter used across IdealTree modules. */
export class Emitter<Events extends EventMap> {
  private readonly listeners = new Map<keyof Events, Set<EventHandler<unknown>>>();

  on<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as EventHandler<unknown>);
    return () => this.off(event, handler);
  }

  off<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): void {
    this.listeners.get(event)?.delete(handler as EventHandler<unknown>);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const handler of set) {
      handler(payload);
    }
  }

  removeAllListeners(): void {
    this.listeners.clear();
  }
}

export class IdealTreeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "IdealTreeError";
    this.code = code;
  }
}

export function createNodeId(prefix = "node"): NodeId {
  const rand = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}_${time}_${rand}`;
}

export function emptyClock(): VectorClock {
  return Object.freeze({});
}

export function incrementClock(clock: VectorClock, nodeId: NodeId): VectorClock {
  return Object.freeze({
    ...clock,
    [nodeId]: (clock[nodeId] ?? 0) + 1,
  });
}

export function mergeClocks(a: VectorClock, b: VectorClock): VectorClock {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const result: Record<string, number> = {};
  for (const key of keys) {
    result[key] = Math.max(a[key] ?? 0, b[key] ?? 0);
  }
  return Object.freeze(result);
}

/**
 * Compare two vector clocks.
 * -1: a < b (a happened-before b)
 *  1: a > b (b happened-before a)
 *  0: a == b
 *  null: concurrent / conflict
 */
export function compareClocks(a: VectorClock, b: VectorClock): -1 | 0 | 1 | null {
  let aLess = false;
  let bLess = false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);

  for (const key of keys) {
    const av = a[key] ?? 0;
    const bv = b[key] ?? 0;
    if (av < bv) aLess = true;
    if (av > bv) bLess = true;
  }

  if (aLess && bLess) return null;
  if (aLess) return -1;
  if (bLess) return 1;
  return 0;
}

export function now(): Timestamp {
  return Date.now();
}

/** Stable JSON stringification for hashing and equality. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      sorted[key] = sortKeys(obj[key]);
    }
    return sorted;
  }
  return value;
}

/** FNV-1a 32-bit hash encoded as hex — fast content addressing for local ops. */
export async function hashBytes(data: Uint8Array | string): Promise<ContentHash> {
  const bytes =
    typeof data === "string" ? new TextEncoder().encode(data) : data;

  // Prefer Web Crypto when available (Node 20+, browsers).
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return bufferToHex(new Uint8Array(digest));
  }

  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function bufferToHex(buf: Uint8Array): string {
  let out = "";
  for (let i = 0; i < buf.length; i++) {
    out += buf[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new IdealTreeError("ASSERTION_FAILED", message);
  }
}
