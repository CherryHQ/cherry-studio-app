import type {
  AgentMessageListItem,
  AgentPart,
  AgentSession,
} from '@cherrystudio/remote-protocol/agent';

import { REMOTE_READ_CACHE_POLICY } from './remoteReadCachePolicy';

type Window = {
  messages: AgentMessageListItem[];
  version: string;
  hasOlderMessages: boolean;
  readAt: number;
};
type Value = { value: unknown; bytes: number };
const MAX_ESTIMATION_DEPTH = 64;

function estimateValueBytes(value: unknown, maxBytes: number): number {
  let total = 0;
  let ancestors: Set<object> | undefined;

  function visit(current: unknown, depth: number): void {
    if (typeof current === 'string') {
      total += (current.length + 2) * 2;
    } else if (current === null || typeof current !== 'object') {
      total += 8;
    } else if (ArrayBuffer.isView(current) || current instanceof ArrayBuffer) {
      total += current.byteLength;
    } else {
      const isArray = Array.isArray(current);
      const prototype = Object.getPrototypeOf(current);
      ancestors ??= new Set();
      if (
        depth >= MAX_ESTIMATION_DEPTH ||
        ancestors.has(current) ||
        (!isArray && prototype !== Object.prototype && prototype !== null)
      ) {
        total = Infinity;
        return;
      }

      ancestors.add(current);
      total += 4; // Container delimiters.
      if (isArray) {
        for (let index = 0; index < current.length && total <= maxBytes; index++) {
          total += 2;
          if (total > maxBytes) break;
          visit(current[index], depth + 1);
        }
      } else {
        const record = current as Record<string, unknown>;
        for (const key in record) {
          if (total > maxBytes) break;
          if (!Object.hasOwn(record, key)) continue;
          total += (key.length + 4) * 2;
          if (total > maxBytes) break;
          visit(record[key], depth + 1);
        }
      }
      ancestors.delete(current);
    }
  }

  visit(value, 0);
  return total;
}

export type ReadCacheEntry = {
  connectionId: string;
  binding: string;
  sessionId: string;
  grantId: string;
  generation: number;
  epochGeneration: number;
  invalidated: boolean;
  active: number;
  touched: number;
  epoch?: string;
  historyVersion?: string;
  values: Map<string, Value>;
};
/** Retains protocol values only. Entry identity and generation fence late writes after invalidation. */
export class RemoteSessionReadCache {
  private readonly entries = new Map<string, ReadCacheEntry>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private bytes = 0;
  private inactiveCount = 0;
  private lastSweepAt: number;
  constructor(
    private readonly policy = REMOTE_READ_CACHE_POLICY,
    private readonly now = Date.now,
  ) {
    this.lastSweepAt = this.now();
  }
  private key(binding: string, sessionId: string) {
    return `${binding.length}:${binding}${sessionId}`;
  }
  entry(connectionId: string, binding: string, grantId: string, sessionId: string) {
    const key = this.key(binding, sessionId);
    const now = this.now();
    let entry = this.entries.get(key);
    if (entry && !entry.active && now - entry.touched >= this.policy.idleMs) {
      this.remove(entry, false);
      entry = this.entries.get(key);
    }
    if (!entry) {
      entry = {
        connectionId,
        binding,
        grantId,
        sessionId,
        generation: 0,
        epochGeneration: 0,
        invalidated: false,
        active: 0,
        touched: now,
        values: new Map(),
      };
      this.entries.set(key, entry);
      this.inactiveCount++;
    }
    entry.touched = now;
    this.prune(entry);
    return entry;
  }
  find(binding: string, sessionId: string) {
    const entry = this.entries.get(this.key(binding, sessionId));
    return entry && (entry.active || this.now() - entry.touched < this.policy.idleMs)
      ? entry
      : undefined;
  }
  beginHistory(entry: ReadCacheEntry, version: string) {
    if (entry.historyVersion && BigInt(version) < BigInt(entry.historyVersion)) return false;
    if (entry.historyVersion !== version) {
      entry.generation++;
      entry.historyVersion = version;
    }
    return true;
  }
  valid(entry: ReadCacheEntry, generation = entry.generation) {
    return (
      this.entries.get(this.key(entry.binding, entry.sessionId)) === entry &&
      entry.generation === generation
    );
  }
  get<T>(entry: ReadCacheEntry, key: string): T | undefined {
    if (!this.valid(entry)) return;
    return entry.values.get(key)?.value as T | undefined;
  }
  put(entry: ReadCacheEntry, generation: number, key: string, value: unknown) {
    if (!this.valid(entry, generation)) return;
    const bytes = estimateValueBytes(value, this.policy.maxValueBytes);
    const previous = entry.values.get(key);
    if (previous) this.bytes -= previous.bytes;
    entry.values.delete(key);
    if (Number.isFinite(bytes) && bytes <= this.policy.maxValueBytes) {
      entry.values.set(key, { value, bytes });
      this.bytes += bytes;
    }
    entry.touched = this.now();
    this.prune();
    this.notify(entry);
  }
  preview(entry: ReadCacheEntry) {
    const session = this.get<AgentSession>(entry, 'session');
    if (!session) return;
    const window = this.get<Window>(entry, 'window');
    const rows = window?.messages.flatMap((message) => {
      const parts = this.get<AgentPart[]>(entry, this.partsKey(message));
      return parts ? [{ message, parts }] : [];
    });
    return {
      session,
      ...(window
        ? { window: { ...window, rows: rows!, complete: rows!.length === window.messages.length } }
        : {}),
    };
  }
  partsKey(message: AgentMessageListItem) {
    return JSON.stringify(['parts', message.messageId, message.revision]);
  }
  setEpoch(entry: ReadCacheEntry, epoch: string) {
    if (entry.epoch !== undefined && entry.epoch !== epoch) {
      entry.generation++;
      entry.epochGeneration++;
      entry.historyVersion = undefined;
      for (const [key, value] of entry.values) {
        if (key === 'window' || key.startsWith('["parts"')) {
          entry.values.delete(key);
          this.bytes -= value.bytes;
        }
      }
      this.notify(entry);
    }
    entry.epoch = epoch;
  }
  retain(entry: ReadCacheEntry) {
    if (!entry.active && this.valid(entry)) this.inactiveCount--;
    entry.active++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.active--;
      entry.touched = this.now();
      if (!entry.active && this.valid(entry)) {
        this.inactiveCount++;
        this.prune();
      }
    };
  }
  subscribe(binding: string, sessionId: string, listener: () => void) {
    const key = this.key(binding, sessionId);
    const listeners = this.listeners.get(key) ?? new Set();
    this.listeners.set(key, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(key);
    };
  }
  private notify(entry: ReadCacheEntry) {
    for (const listener of this.listeners.get(this.key(entry.binding, entry.sessionId)) ?? [])
      listener();
  }
  remove(entry: ReadCacheEntry, invalidated = true) {
    if (!this.valid(entry)) return;
    entry.invalidated = invalidated;
    this.entries.delete(this.key(entry.binding, entry.sessionId));
    if (!entry.active) this.inactiveCount--;
    for (const value of entry.values.values()) this.bytes -= value.bytes;
    entry.values.clear();
    this.notify(entry);
  }
  invalidate(connectionId: string, grantId?: string) {
    for (const entry of this.entries.values())
      if (entry.connectionId === connectionId && (!grantId || entry.grantId === grantId))
        this.remove(entry);
  }
  clear() {
    for (const entry of this.entries.values()) this.remove(entry);
    this.lastSweepAt = this.now();
  }
  private prune(protectedEntry?: ReadCacheEntry) {
    const now = this.now();
    const sweepDue = this.inactiveCount > 0 && now - this.lastSweepAt >= this.policy.idleMs;
    if (
      this.bytes <= this.policy.maxBytes &&
      this.inactiveCount <= this.policy.maxInactiveSessions &&
      !sweepDue
    ) {
      return;
    }

    this.lastSweepAt = now;
    const inactive = [...this.entries.values()]
      .filter((entry) => entry !== protectedEntry && !entry.active)
      .sort((a, b) => a.touched - b.touched);
    for (const entry of inactive) {
      if (
        !entry.active &&
        (now - entry.touched >= this.policy.idleMs ||
          this.inactiveCount > this.policy.maxInactiveSessions ||
          this.bytes > this.policy.maxBytes)
      ) {
        this.remove(entry, false);
      }
    }
    // Active views can hold values, but they cannot pin an unbounded cache.
    if (this.bytes <= this.policy.maxBytes) return;
    for (const entry of this.entries.values()) {
      for (const [key, value] of entry.values) {
        if (this.bytes <= this.policy.maxBytes) return;
        entry.values.delete(key);
        this.bytes -= value.bytes;
        this.notify(entry);
      }
    }
  }
}
