/**
 * Backend cache corresponding to Cherry Desktop's Main CacheService.
 *
 * Mobile keeps the Main-owned memory and persist tiers. Electron-only shared
 * cache relay, BrowserWindow synchronization, and IPC handlers are omitted
 * because frontend and backend execute in one Hermes runtime.
 */

import { loggerService } from '@logger';
import { createMMKV } from 'react-native-mmkv';

import { BaseService, Injectable } from '@/backend/core/lifecycle';
import { profileScopedName } from '@/shared/data/activeProfile';
import {
  type BackendCacheKey,
  type BackendPersistCacheKey,
  type BackendPersistCacheSchema,
  DefaultBackendPersistCache,
  type InferBackendCacheValue,
} from '@/shared/data/cache/cacheSchemas';
import { adaptCacheStorage, type CacheStorage } from '@/shared/data/cache/cacheStorage';
import type { CacheEntry } from '@/shared/data/cache/cacheTypes';
import { deepEqual } from '@/shared/utils/deepEqual';

const logger = loggerService.withContext('BackendCacheService');

export { createInMemoryCacheStorage as createInMemoryBackendCacheStorage } from '@/shared/data/cache/cacheStorage';

type MemorySubscriber<K extends BackendCacheKey> = (
  newValue: InferBackendCacheValue<K> | undefined,
  oldValue: InferBackendCacheValue<K> | undefined,
) => void;

type PersistSubscriber<K extends BackendPersistCacheKey> = (
  newValue: BackendPersistCacheSchema[K],
  oldValue: BackendPersistCacheSchema[K],
) => void;

type Subscriber = (newValue: unknown, oldValue: unknown) => void;

@Injectable('CacheService')
export class CacheService extends BaseService {
  private readonly memory = new Map<string, CacheEntry>();
  private readonly persist = new Map<BackendPersistCacheKey, unknown>();
  private readonly failedPersistKeys = new Set<BackendPersistCacheKey>();
  private readonly memorySubscribers = new Map<string, Set<Subscriber>>();
  private readonly persistSubscribers = new Map<string, Set<Subscriber>>();
  private initialized = false;
  private disposed = false;

  /**
   * The default storage is resolved here rather than injected because MMKV is
   * process-wide: a second instance would read the same file, so there is
   * nothing for the container to own. Tests pass an in-memory storage directly.
   */
  constructor(
    private readonly storage: CacheStorage = adaptCacheStorage(
      createMMKV({ id: profileScopedName('cherry-backend-cache-persist') }),
    ),
  ) {
    super();
  }

  protected override onInit(): void {
    if (this.initialized) {
      return;
    }
    if (this.disposed) {
      throw new Error('CacheService has been disposed');
    }

    this.loadPersist();
    this.initialized = true;
  }

  /**
   * Every other service reads the cache, so this must not run until they have
   * all stopped — which reverse-order teardown guarantees, since everything that
   * uses the cache depends on it.
   */
  protected override onStop(): void {
    if (this.disposed) {
      return;
    }

    this.memory.clear();
    this.persist.clear();
    this.failedPersistKeys.clear();
    this.memorySubscribers.clear();
    this.persistSubscribers.clear();
    this.initialized = false;
    this.disposed = true;
  }

  get<K extends BackendCacheKey>(key: K): InferBackendCacheValue<K> | undefined {
    this.assertReady();
    const entry = this.memory.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expireAt !== undefined && Date.now() > entry.expireAt) {
      this.memory.delete(key);
      return undefined;
    }
    return entry.value as InferBackendCacheValue<K>;
  }

  set<K extends BackendCacheKey>(key: K, value: InferBackendCacheValue<K>, ttl?: number): void {
    this.assertReady();
    const oldValue = this.get(key);
    this.memory.set(key, {
      expireAt: ttl ? Date.now() + ttl : undefined,
      value,
    });

    if (!deepEqual(oldValue, value)) {
      this.notify(this.memorySubscribers, key, value, oldValue);
    }
  }

  has<K extends BackendCacheKey>(key: K): boolean {
    return this.get(key) !== undefined;
  }

  delete<K extends BackendCacheKey>(key: K): boolean {
    this.assertReady();
    const oldValue = this.get(key);
    const removed = this.memory.delete(key);
    if (oldValue !== undefined) {
      this.notify(this.memorySubscribers, key, undefined, oldValue);
    }
    return removed;
  }

  subscribeChange<K extends BackendCacheKey>(key: K, callback: MemorySubscriber<K>): () => void {
    this.assertReady();
    return this.subscribe(this.memorySubscribers, key, callback as Subscriber);
  }

  getPersist<K extends BackendPersistCacheKey>(key: K): BackendPersistCacheSchema[K] {
    this.assertReady();
    const value = this.persist.get(key);
    return (
      value !== undefined ? value : DefaultBackendPersistCache[key]
    ) as BackendPersistCacheSchema[K];
  }

  /** Callers that need a durable checkpoint must distinguish a failed read from an empty key. */
  ensurePersisted(key: BackendPersistCacheKey): void {
    this.assertReady();
    if (this.failedPersistKeys.has(key)) {
      this.setPersist(key, this.getPersist(key));
      if (this.failedPersistKeys.has(key)) throw new Error(`Failed to persist cache key "${key}"`);
    } else if (!this.persist.has(key)) {
      // A read error at startup leaves the key absent. Retry before using its default.
      this.loadPersistKey(key);
    }
  }

  setPersist<K extends BackendPersistCacheKey>(key: K, value: BackendPersistCacheSchema[K]): void {
    this.assertReady();
    const oldValue = this.getPersist(key);
    const changed = !deepEqual(oldValue, value);
    if (!changed && !this.failedPersistKeys.has(key)) {
      return;
    }

    const isDefault = deepEqual(value, DefaultBackendPersistCache[key]);

    if (changed) {
      if (isDefault) {
        this.persist.delete(key);
      } else {
        this.persist.set(key, value);
      }
      this.notify(this.persistSubscribers, key, value, oldValue);
    }

    try {
      if (isDefault) {
        this.storage.delete(key);
      } else {
        this.storage.set(key, JSON.stringify(value));
      }
      this.failedPersistKeys.delete(key);
    } catch (error) {
      this.failedPersistKeys.add(key);
      logger.error(`Failed to persist backend cache key "${key}"`, error as Error);
    }
  }

  hasPersist<K extends BackendPersistCacheKey>(key: K): boolean {
    return !deepEqual(this.getPersist(key), DefaultBackendPersistCache[key]);
  }

  deletePersist<K extends BackendPersistCacheKey>(key: K): void {
    this.setPersist(key, DefaultBackendPersistCache[key]);
  }

  subscribePersistChange<K extends BackendPersistCacheKey>(
    key: K,
    callback: PersistSubscriber<K>,
  ): () => void {
    this.assertReady();
    return this.subscribe(this.persistSubscribers, key, callback as Subscriber);
  }

  private subscribe(
    subscriptions: Map<string, Set<Subscriber>>,
    key: string,
    callback: Subscriber,
  ): () => void {
    let callbacks = subscriptions.get(key);
    if (!callbacks) {
      callbacks = new Set();
      subscriptions.set(key, callbacks);
    }
    callbacks.add(callback);

    return () => {
      callbacks.delete(callback);
      if (callbacks.size === 0) {
        subscriptions.delete(key);
      }
    };
  }

  private notify(
    subscriptions: Map<string, Set<Subscriber>>,
    key: string,
    newValue: unknown,
    oldValue: unknown,
  ): void {
    const callbacks = subscriptions.get(key);
    if (!callbacks) {
      return;
    }

    for (const callback of [...callbacks]) {
      try {
        callback(newValue, oldValue);
      } catch (error) {
        logger.error(`Backend cache subscriber failed for "${key}"`, error as Error);
      }
    }
  }

  resetForRestore(): void {
    // The receiving device keeps its analytics identity and unacknowledged reports.
    for (const key of this.storage.getAllKeys()) {
      if (key !== 'analytics.delivery') this.storage.delete(key);
    }
    this.memory.clear();
    this.persist.clear();
    this.failedPersistKeys.clear();
  }

  private loadPersistKey(key: BackendPersistCacheKey): void {
    const stored = this.storage.getString(key);
    if (stored === undefined) return;
    try {
      const value = JSON.parse(stored) as BackendPersistCacheSchema[typeof key];
      if (deepEqual(value, DefaultBackendPersistCache[key])) {
        this.storage.delete(key);
      } else {
        this.persist.set(key, value);
      }
    } catch (error) {
      logger.error(`Dropping corrupted backend cache entry "${key}"`, error as Error);
      this.storage.delete(key);
    }
  }

  private loadPersist(): void {
    this.persist.clear();
    const schemaKeys = Object.keys(DefaultBackendPersistCache) as BackendPersistCacheKey[];

    for (const key of schemaKeys) {
      try {
        this.loadPersistKey(key);
      } catch (error) {
        logger.error(`Failed to read backend cache key "${key}"`, error as Error);
      }
    }

    try {
      for (const storedKey of this.storage.getAllKeys()) {
        if (!(storedKey in DefaultBackendPersistCache)) {
          this.storage.delete(storedKey);
        }
      }
    } catch (error) {
      logger.error('Failed to prune backend cache keys', error as Error);
    }
  }

  private assertReady(): void {
    if (!this.initialized || this.disposed) {
      throw new Error('CacheService is not initialized');
    }
  }
}
