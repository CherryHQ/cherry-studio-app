import { DefaultPersistCache } from '@/shared/data/cache/cacheSchemas';

import { CacheService, createInMemoryKvStorage } from '../CacheService';

const MEMORY_KEY = 'internal.memory_probe.frontend' as const;
const SCROLL_ANCHOR_LIMIT = 100;

describe('CacheService memory tier', () => {
  let service: CacheService;

  beforeEach(() => {
    service = new CacheService(createInMemoryKvStorage());
  });

  test('set/get roundtrip with typed template key', () => {
    expect(service.get(MEMORY_KEY)).toBeUndefined();
    service.set(MEMORY_KEY, 'key-1');
    expect(service.get(MEMORY_KEY)).toBe('key-1');
    expect(service.has(MEMORY_KEY)).toBe(true);
  });

  test('casual API stores dynamic keys', () => {
    service.setCasual('my.dynamic.key', { a: 1 });
    expect(service.getCasual<{ a: number }>('my.dynamic.key')).toEqual({ a: 1 });
    expect(service.hasCasual('my.dynamic.key')).toBe(true);
    expect(service.deleteCasual('my.dynamic.key')).toBe(true);
    expect(service.getCasual('my.dynamic.key')).toBeUndefined();
  });

  test('delete removes the entry and tolerates missing keys', () => {
    service.set(MEMORY_KEY, 'key-1');
    expect(service.delete(MEMORY_KEY)).toBe(true);
    expect(service.get(MEMORY_KEY)).toBeUndefined();
    expect(service.delete(MEMORY_KEY)).toBe(true);
  });

  test('delete is refused while a hook references the key', () => {
    service.set(MEMORY_KEY, 'key-1');
    service.registerHook(MEMORY_KEY);
    expect(service.delete(MEMORY_KEY)).toBe(false);
    expect(service.get(MEMORY_KEY)).toBe('key-1');

    service.unregisterHook(MEMORY_KEY);
    expect(service.delete(MEMORY_KEY)).toBe(true);
  });

  test('hook reference counting requires all hooks to unregister', () => {
    service.registerHook(MEMORY_KEY);
    service.registerHook(MEMORY_KEY);
    service.unregisterHook(MEMORY_KEY);
    expect(service.delete(MEMORY_KEY)).toBe(false);
    service.unregisterHook(MEMORY_KEY);
    expect(service.delete(MEMORY_KEY)).toBe(true);
  });

  test('deep-equal set is a no-op and does not notify subscribers', () => {
    const subscriber = jest.fn();
    service.setCasual('some.object.key', { list: [1, 2] });
    service.subscribe('some.object.key', subscriber);

    service.setCasual('some.object.key', { list: [1, 2] });
    expect(subscriber).not.toHaveBeenCalled();

    service.setCasual('some.object.key', { list: [1, 2, 3] });
    expect(subscriber).toHaveBeenCalledTimes(1);
  });

  test('subscribers are notified on set and can unsubscribe', () => {
    const subscriber = jest.fn();
    const unsubscribe = service.subscribe(MEMORY_KEY, subscriber);

    service.set(MEMORY_KEY, 'key-1');
    expect(subscriber).toHaveBeenCalledTimes(1);

    unsubscribe();
    service.set(MEMORY_KEY, 'key-2');
    expect(subscriber).toHaveBeenCalledTimes(1);
  });

  test('a throwing subscriber does not break other subscribers', () => {
    const broken = jest.fn(() => {
      throw new Error('boom');
    });
    const healthy = jest.fn();
    service.subscribe(MEMORY_KEY, broken);
    service.subscribe(MEMORY_KEY, healthy);

    service.set(MEMORY_KEY, 'key-1');
    expect(broken).toHaveBeenCalledTimes(1);
    expect(healthy).toHaveBeenCalledTimes(1);
  });

  test('subscriber unsubscribe and resubscribe during notification iterates a stable snapshot', () => {
    let calls = 0;
    let unsubscribe = () => {};
    const resubscribing = jest.fn(() => {
      calls += 1;
      unsubscribe();
      unsubscribe = service.subscribe(MEMORY_KEY, resubscribing);
    });
    const sibling = jest.fn();

    unsubscribe = service.subscribe(MEMORY_KEY, resubscribing);
    service.subscribe(MEMORY_KEY, sibling);

    service.set(MEMORY_KEY, 'key-1');
    expect(calls).toBe(1);
    expect(resubscribing).toHaveBeenCalledTimes(1);
    expect(sibling).toHaveBeenCalledTimes(1);

    service.set(MEMORY_KEY, 'key-2');
    expect(calls).toBe(2);
    expect(sibling).toHaveBeenCalledTimes(2);
  });

  test('bounds scroll anchors to 100 and notifies subscribers after eviction', () => {
    const oldest = 'chat.scroll_anchor.0';
    service.set(MEMORY_KEY, 'other template');
    service.set(oldest, null);
    const observed = jest.fn(() => service.get(oldest));
    service.subscribe(oldest, observed);
    const scan = jest.spyOn(service['memoryCache'], 'keys');

    for (let index = 1; index <= SCROLL_ANCHOR_LIMIT; index++) {
      service.set(`chat.scroll_anchor.${index}`, null);
    }

    expect(scan).not.toHaveBeenCalled();
    expect(observed).toHaveBeenCalledTimes(1);
    expect(observed).toHaveReturnedWith(undefined);
    expect(service.get(oldest)).toBeUndefined();
    expect(service.get('chat.scroll_anchor.100')).toBeNull();
    expect(service.get(MEMORY_KEY)).toBe('other template');
    expect(service.getStats().summary.memory.totalCount).toBe(SCROLL_ANCHOR_LIMIT + 1);
  });

  test.each(['chat.last_seen_turn', 'chat.draft_workspace'] as const)(
    'retains all %s entries beyond 100',
    (prefix) => {
      for (let index = 0; index <= SCROLL_ANCHOR_LIMIT; index++) {
        if (prefix === 'chat.draft_workspace') {
          service.set(`${prefix}.${index}`, { folderId: `value-${index}` });
        } else {
          service.set(`${prefix}.${index}`, `value-${index}`);
        }
      }

      for (const index of [0, 100]) {
        const value = `value-${index}`;
        expect(service.get(`${prefix}.${index}`)).toEqual(
          prefix === 'chat.draft_workspace' ? { folderId: value } : value,
        );
      }
      expect(service.getStats().summary.memory.totalCount).toBe(SCROLL_ANCHOR_LIMIT + 1);
    },
  );

  test('refreshes scroll anchor eviction order on same-value writes only', () => {
    for (let index = 0; index < SCROLL_ANCHOR_LIMIT; index++) {
      service.set(`chat.scroll_anchor.${index}`, null);
    }
    expect(service.get('chat.scroll_anchor.0')).toBeNull();
    service.set('chat.scroll_anchor.1', null);

    service.set('chat.scroll_anchor.new', null);
    service.set('chat.scroll_anchor.newer', null);

    expect(service.get('chat.scroll_anchor.0')).toBeUndefined();
    expect(service.get('chat.scroll_anchor.1')).toBeNull();
    expect(service.get('chat.scroll_anchor.2')).toBeUndefined();
    expect(service.get('chat.scroll_anchor.3')).toBeNull();
  });

  test('reads a live scroll anchor without writing to the memory cache', () => {
    const key = 'chat.scroll_anchor.session';
    service.set(key, null);
    const set = jest.spyOn(service['memoryCache'], 'set');
    const remove = jest.spyOn(service['memoryCache'], 'delete');

    expect(service.get(key)).toBeNull();
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  test('does not iterate the memory cache on scroll anchor writes under the cap', () => {
    const memory = service['memoryCache'];
    const scans = [
      jest.spyOn(memory, 'keys'),
      jest.spyOn(memory, 'values'),
      jest.spyOn(memory, 'entries'),
      jest.spyOn(memory, 'forEach'),
      jest.spyOn(memory, Symbol.iterator),
    ];
    service.set('chat.scroll_anchor.session', null);
    service.registerHook('chat.scroll_anchor.session');
    service.set('chat.scroll_anchor.session', { key: 'message', offset: 10 });
    service.unregisterHook('chat.scroll_anchor.session');

    for (const scan of scans) expect(scan).not.toHaveBeenCalled();
  });

  test('keeps mounted entries over the cap until their final hook unregisters', () => {
    const first = 'chat.scroll_anchor.0';
    for (let index = 0; index <= SCROLL_ANCHOR_LIMIT; index++) {
      const key = `chat.scroll_anchor.${index}` as const;
      service.registerHook(key);
      service.set(key, null);
    }
    service.registerHook(first);
    expect(service.getStats().summary.memory.totalCount).toBe(SCROLL_ANCHOR_LIMIT + 1);
    service.set('chat.scroll_anchor.unmounted', null);
    expect(service.get('chat.scroll_anchor.unmounted')).toBeUndefined();

    service.unregisterHook(first);
    expect(service.get(first)).toBeNull();
    service.unregisterHook(first);

    expect(service.get(first)).toBeUndefined();
    expect(service.get('chat.scroll_anchor.1')).toBeNull();
    expect(service.getStats().summary.memory.totalCount).toBe(SCROLL_ANCHOR_LIMIT);
  });

  test.each(['resetForRestore', 'cleanup'] as const)(
    '%s releases scroll anchor capacity',
    (reset) => {
      for (let index = 0; index < SCROLL_ANCHOR_LIMIT; index++) {
        service.set(`chat.scroll_anchor.old-${index}`, null);
      }
      service[reset]();
      expect(service['boundedTemplateEntries'].every(({ keys }) => keys.size === 0)).toBe(true);
      for (let index = 0; index < SCROLL_ANCHOR_LIMIT; index++) {
        service.set(`chat.scroll_anchor.new-${index}`, null);
      }
      expect(service.get('chat.scroll_anchor.old-0')).toBeUndefined();
      expect(service.get('chat.scroll_anchor.new-0')).toBeNull();
      expect(service.getStats().summary.memory.totalCount).toBe(SCROLL_ANCHOR_LIMIT);
    },
  );
});

describe('CacheService TTL', () => {
  let service: CacheService;

  beforeEach(() => {
    jest.useFakeTimers();
    service = new CacheService(createInMemoryKvStorage());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('entries expire lazily after their TTL', () => {
    service.set(MEMORY_KEY, 'key-1', 1000);
    expect(service.get(MEMORY_KEY)).toBe('key-1');
    expect(service.hasTTL(MEMORY_KEY)).toBe(true);

    jest.advanceTimersByTime(1001);
    expect(service.has(MEMORY_KEY)).toBe(false);
    expect(service.get(MEMORY_KEY)).toBeUndefined();
  });

  test('expiry on read notifies subscribers', () => {
    const subscriber = jest.fn();
    service.set(MEMORY_KEY, 'key-1', 1000);
    service.subscribe(MEMORY_KEY, subscriber);

    jest.advanceTimersByTime(1001);
    expect(service.get(MEMORY_KEY)).toBeUndefined();
    expect(subscriber).toHaveBeenCalledTimes(1);
  });

  test.each(['get', 'has', 'delete'] as const)(
    'frees space for a new scroll anchor after removal via %s',
    (remove) => {
      const removedKey = 'chat.scroll_anchor.removed';
      for (let index = 0; index < SCROLL_ANCHOR_LIMIT - 1; index++) {
        service.set(`chat.scroll_anchor.${index}`, null);
      }
      service.set(removedKey, null, 1000);

      jest.advanceTimersByTime(1001);
      service[remove](removedKey);
      expect(service.getStats().summary.memory.totalCount).toBe(SCROLL_ANCHOR_LIMIT - 1);
      service.set('chat.scroll_anchor.new', null);
      expect(service.get('chat.scroll_anchor.0')).toBeNull();
      expect(service.get('chat.scroll_anchor.new')).toBeNull();
      expect(service.getStats().summary.memory.totalCount).toBe(SCROLL_ANCHOR_LIMIT);
    },
  );

  test('same-value set still refreshes the TTL', () => {
    service.set(MEMORY_KEY, 'key-1', 1000);
    jest.advanceTimersByTime(900);
    service.set(MEMORY_KEY, 'key-1', 1000);

    jest.advanceTimersByTime(900);
    expect(service.get(MEMORY_KEY)).toBe('key-1');

    jest.advanceTimersByTime(200);
    expect(service.get(MEMORY_KEY)).toBeUndefined();
  });

  test('set without TTL clears a previous TTL', () => {
    service.set(MEMORY_KEY, 'key-1', 1000);
    service.set(MEMORY_KEY, 'key-1');
    expect(service.hasTTL(MEMORY_KEY)).toBe(false);

    jest.advanceTimersByTime(2000);
    expect(service.get(MEMORY_KEY)).toBe('key-1');
  });
});

describe('CacheService persist tier', () => {
  test('getPersist falls back to schema default and never returns undefined', () => {
    const service = new CacheService(createInMemoryKvStorage());
    expect(service.getPersist('internal.persist_probe')).toBe(0);
    expect(service.hasPersist('internal.persist_probe')).toBe(false);
  });

  test('setPersist writes through and survives a "restart" on the same storage', () => {
    const storage = createInMemoryKvStorage();
    const service = new CacheService(storage);

    service.setPersist('internal.persist_probe', 42);
    expect(service.getPersist('internal.persist_probe')).toBe(42);
    expect(service.hasPersist('internal.persist_probe')).toBe(true);

    const reloaded = new CacheService(storage);
    expect(reloaded.getPersist('internal.persist_probe')).toBe(42);
  });

  test('setPersist notifies subscribers and skips no-op writes', () => {
    const storage = createInMemoryKvStorage();
    const write = jest.spyOn(storage, 'set');
    const remove = jest.spyOn(storage, 'delete');
    const service = new CacheService(storage);
    const subscriber = jest.fn();
    service.subscribe('skills.translations', subscriber);

    service.setPersist('skills.translations', {});
    service.setPersist('skills.translations', { 'revision:en-US': 'text' });
    service.setPersist('skills.translations', { 'revision:en-US': 'text' });

    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  });

  test('setting the default value removes the stored entry (absent = default)', () => {
    const storage = createInMemoryKvStorage();
    const service = new CacheService(storage);

    service.setPersist('internal.persist_probe', 42);
    expect(storage.getAllKeys()).toContain('internal.persist_probe');

    service.setPersist('internal.persist_probe', 0);
    expect(storage.getAllKeys()).not.toContain('internal.persist_probe');
    expect(service.getPersist('internal.persist_probe')).toBe(0);
  });

  test('deletePersist resets to the schema default', () => {
    const storage = createInMemoryKvStorage();
    const service = new CacheService(storage);
    const subscriber = jest.fn();
    service.subscribe('internal.persist_probe', subscriber);

    service.setPersist('internal.persist_probe', 7);
    service.deletePersist('internal.persist_probe');

    expect(service.getPersist('internal.persist_probe')).toBe(0);
    expect(service.hasPersist('internal.persist_probe')).toBe(false);
    expect(storage.getAllKeys()).not.toContain('internal.persist_probe');
    expect(subscriber).toHaveBeenCalledTimes(2);
  });

  test('a failed storage write self-heals on a same-value retry', () => {
    const storage = createInMemoryKvStorage();
    const originalSet = storage.set.bind(storage);
    let failNext = true;
    storage.set = (key, value) => {
      if (failNext) {
        failNext = false;
        throw new Error('mmkv write failed');
      }
      originalSet(key, value);
    };
    const service = new CacheService(storage);

    service.setPersist('internal.persist_probe', 42);
    expect(service.getPersist('internal.persist_probe')).toBe(42);
    expect(storage.getAllKeys()).not.toContain('internal.persist_probe');

    // Same-value retry must not be short-circuited away from storage
    service.setPersist('internal.persist_probe', 42);
    expect(storage.getAllKeys()).toContain('internal.persist_probe');
    expect(new CacheService(storage).getPersist('internal.persist_probe')).toBe(42);
  });

  test('a stale stored entry equal to the default is physically removed', () => {
    const storage = createInMemoryKvStorage();
    // e.g. an override persisted before a schema-default change made it default-equal
    storage.set('internal.persist_probe', JSON.stringify(0));

    const service = new CacheService(storage);
    expect(storage.getAllKeys()).not.toContain('internal.persist_probe');
    expect(service.getPersist('internal.persist_probe')).toBe(0);
  });

  test('retries a failed default removal without notifying subscribers again', () => {
    const storage = createInMemoryKvStorage();
    const service = new CacheService(storage);
    service.setPersist('internal.persist_probe', 42);
    const subscriber = jest.fn();
    service.subscribe('internal.persist_probe', subscriber);
    const remove = jest.spyOn(storage, 'delete').mockImplementationOnce(() => {
      throw new Error('mmkv delete failed');
    });

    service.deletePersist('internal.persist_probe');
    expect(service.getPersist('internal.persist_probe')).toBe(0);
    expect(storage.getString('internal.persist_probe')).toBe('42');
    service.deletePersist('internal.persist_probe');
    service.deletePersist('internal.persist_probe');

    expect(remove).toHaveBeenCalledTimes(2);
    expect(storage.getString('internal.persist_probe')).toBeUndefined();
    expect(subscriber).toHaveBeenCalledTimes(1);
  });

  test('a corrupted stored entry falls back to default and is dropped', () => {
    const storage = createInMemoryKvStorage();
    storage.set('internal.persist_probe', '{not json');

    const service = new CacheService(storage);
    expect(service.getPersist('internal.persist_probe')).toBe(0);
    expect(storage.getAllKeys()).not.toContain('internal.persist_probe');
  });

  test('storage keys that left the schema are pruned on load', () => {
    const storage = createInMemoryKvStorage();
    storage.set('legacy.removed_key', JSON.stringify('stale'));

    // oxlint-disable-next-line eslint/no-new -- Constructor-time pruning is the behavior under test.
    new CacheService(storage);
    expect(storage.getAllKeys()).not.toContain('legacy.removed_key');
  });
});

describe('CacheService getStats', () => {
  test('reports per-tier counts and details', () => {
    jest.useFakeTimers();
    try {
      const service = new CacheService(createInMemoryKvStorage());
      service.set(MEMORY_KEY, 'key-1');
      service.setCasual('temp.expiring_key', 'x', 1000);
      service.registerHook(MEMORY_KEY);
      jest.advanceTimersByTime(1001);

      const stats = service.getStats(true);
      const persistKeyCount = Object.keys(DefaultPersistCache).length;
      expect(stats.summary.memory.totalCount).toBe(2);
      expect(stats.summary.memory.validCount).toBe(1);
      expect(stats.summary.memory.expiredCount).toBe(1);
      expect(stats.summary.memory.withTTLCount).toBe(1);
      expect(stats.summary.memory.hookReferences).toBe(1);
      expect(stats.summary.persist.totalCount).toBe(persistKeyCount);
      expect(stats.summary.total.estimatedBytes).toBeGreaterThan(0);
      expect(stats.details.memory).toHaveLength(2);
      expect(stats.details.persist).toHaveLength(persistKeyCount);
    } finally {
      jest.useRealTimers();
    }
  });
});
