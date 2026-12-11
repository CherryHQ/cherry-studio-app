import { REMOTE_READ_CACHE_POLICY } from '../remoteReadCachePolicy';
import { RemoteSessionReadCache } from '../RemoteSessionReadCache';

it('isolates bindings, expires idle data and fences late writes after removal', () => {
  let now = 0;
  const cache = new RemoteSessionReadCache({ ...REMOTE_READ_CACHE_POLICY, idleMs: 10 }, () => now);
  const old = cache.entry('pc', 'binding', 'grant', 's');
  cache.put(old, 0, 'payload', 'old');
  const other = cache.entry('pc', 'other-binding', 'grant2', 's');
  expect(cache.get(other, 'payload')).toBeUndefined();
  cache.invalidate('pc', 'grant');
  cache.put(old, 0, 'payload', 'late');
  expect(cache.find('binding', 's')).toBeUndefined();
  expect(cache.valid(other)).toBe(true);
  cache.put(other, 0, 'payload', 'remaining');
  now = 10;
  expect(cache.find('other-binding', 's')).toBeUndefined();
  const next = cache.entry('pc', 'other-binding', 'grant2', 's');
  expect(next).not.toBe(other);
  expect(other.invalidated).toBe(false);
  cache.put(other, 0, 'payload', 'late');
  expect(cache.get(next, 'payload')).toBeUndefined();
});

it('does not scan entries while put, entry and release stay within both bounds', () => {
  const cache = new RemoteSessionReadCache();
  const scan = jest.spyOn(cache['entries'], 'values');
  const first = cache.entry('pc', 'binding', 'grant', 'a');
  const second = cache.entry('pc', 'binding', 'grant', 'b');
  const release = cache.retain(first);
  cache.put(first, 0, 'payload', { items: ['one', 2, true] });
  release();

  expect(cache.entry('pc', 'binding', 'grant', 'a')).toBe(first);
  expect(cache.find('binding', 'b')).toBe(second);
  expect(cache.get(first, 'payload')).toEqual({ items: ['one', 2, true] });
  expect(scan).not.toHaveBeenCalled();
});

it('collects idle sessions within both bounds and skips scanning between sweeps', () => {
  let now = 0;
  const cache = new RemoteSessionReadCache({ ...REMOTE_READ_CACHE_POLICY, idleMs: 10 }, () => now);
  const scan = jest.spyOn(cache['entries'], 'values');
  const idle = cache.entry('pc', 'binding', 'grant', 'idle');
  const active = cache.entry('pc', 'binding', 'grant', 'active');
  cache.retain(active);
  cache.put(idle, 0, 'payload', 'old');

  now = 9;
  const fresh = cache.entry('pc', 'binding', 'grant', 'fresh');
  expect(cache.valid(idle)).toBe(true);
  expect(scan).not.toHaveBeenCalled();

  now = 10;
  cache.put(active, 0, 'payload', 'current');
  expect(scan).toHaveBeenCalledTimes(1);
  expect(cache.valid(idle)).toBe(false);
  expect(idle.values.size).toBe(0);
  expect(idle.invalidated).toBe(false);
  expect(cache.valid(active)).toBe(true);
  expect(cache.valid(fresh)).toBe(true);

  now = 19;
  cache.put(active, 0, 'payload', 'updated');
  expect(scan).toHaveBeenCalledTimes(1);
});

it('trims on entry and final release and ignores releases of removed handles', () => {
  let now = 0;
  const cache = new RemoteSessionReadCache(
    {
      ...REMOTE_READ_CACHE_POLICY,
      maxInactiveSessions: 1,
    },
    () => now,
  );
  const first = cache.entry('pc', 'binding', 'grant', 'a');
  const second = cache.entry('pc', 'binding', 'grant', 'b');
  expect(cache.valid(first)).toBe(false);
  expect(cache.valid(second)).toBe(true);

  const release = cache.retain(second);
  const releaseLast = cache.retain(second);
  const third = cache.entry('pc', 'binding', 'grant', 'c');
  expect(cache.valid(third)).toBe(true);
  release();
  expect(cache.valid(third)).toBe(true);
  now++;
  releaseLast();
  expect(cache.valid(third)).toBe(false);
  expect(cache.valid(second)).toBe(true);

  const releaseRemoved = cache.retain(second);
  now += REMOTE_READ_CACHE_POLICY.idleMs;
  cache.clear();
  releaseRemoved();
  releaseRemoved();
  const scan = jest.spyOn(cache['entries'], 'values');
  const fresh = cache.entry('pc', 'binding', 'grant', 'd');
  expect(cache.valid(fresh)).toBe(true);
  expect(scan).not.toHaveBeenCalled();
});

it('preserves the returned entry even with no inactive sessions allowed', () => {
  const cache = new RemoteSessionReadCache({
    ...REMOTE_READ_CACHE_POLICY,
    maxInactiveSessions: 0,
  });
  const entry = cache.entry('pc', 'binding', 'grant', 's');
  expect(cache.valid(entry)).toBe(true);
  cache.retain(entry)();
  expect(cache.valid(entry)).toBe(false);
});

it('estimates bytes internally without JSON serialization', () => {
  const cache = new RemoteSessionReadCache({ ...REMOTE_READ_CACHE_POLICY, maxValueBytes: 80 });
  const entry = cache.entry('pc', 'binding', 'grant', 's');
  const buffer = new ArrayBuffer(16);
  const view = new DataView(buffer, 4, 8);
  const typedArray = new Uint8Array(buffer, 2, 6);
  const object = { text: 'x', rows: [true, null] };
  const large = 'x'.repeat(100);
  const stringify = jest.spyOn(JSON, 'stringify');
  let serializationCount: number;
  try {
    cache.put(entry, 0, 'buffer', buffer);
    cache.put(entry, 0, 'view', view);
    cache.put(entry, 0, 'typed-array', typedArray);
    cache.put(entry, 0, 'object', object);
    cache.put(entry, 0, 'large', large);
    serializationCount = stringify.mock.calls.length;
  } finally {
    stringify.mockRestore();
  }

  expect(serializationCount).toBe(0);
  expect(entry.values.get('buffer')?.bytes).toBe(16);
  expect(entry.values.get('view')?.bytes).toBe(8);
  expect(entry.values.get('typed-array')?.bytes).toBe(6);
  expect(cache.get(entry, 'object')).toBe(object);
  expect(cache.get(entry, 'large')).toBeUndefined();
});

it('bails out on over-budget, cyclic or deeply nested payloads', () => {
  const cache = new RemoteSessionReadCache({ ...REMOTE_READ_CACHE_POLICY, maxValueBytes: 256 });
  const entry = cache.entry('pc', 'binding', 'grant', 's');
  const circular: { self?: unknown } = {};
  circular.self = circular;
  let deep: unknown = null;
  for (let level = 0; level < 100; level++) deep = [deep];
  const readAfterBudget = jest.fn(() => 'unread');
  const oversized = {
    text: 'x'.repeat(256),
    get afterBudget() {
      return readAfterBudget();
    },
  };

  cache.put(entry, 0, 'circular', circular);
  cache.put(entry, 0, 'deep', deep);
  cache.put(entry, 0, 'oversized', oversized);

  expect(entry.values.size).toBe(0);
  expect(readAfterBudget).not.toHaveBeenCalled();
});

it('bounds inactive sessions and active retained bytes without making oversized reads invalid', () => {
  let now = 0;
  const cache = new RemoteSessionReadCache(
    {
      ...REMOTE_READ_CACHE_POLICY,
      maxBytes: 24,
      maxValueBytes: 16,
      maxInactiveSessions: 1,
    },
    () => now,
  );
  const first = cache.entry('pc', 'binding', 'grant', 'a');
  cache.put(first, 0, 'value', 'aaa');
  const second = cache.entry('pc', 'binding', 'grant', 'b');
  const release = cache.retain(second);
  cache.put(second, 0, 'first', 'aaaa');
  cache.put(second, 0, 'second', 'bbbb');
  cache.put(second, 0, 'third', 'cccc');
  expect(cache.get(first, 'value')).toBeUndefined();
  expect(first.invalidated).toBe(false);
  expect(cache.get(second, 'first')).toBeUndefined();
  expect(cache.get(second, 'second')).toBe('bbbb');
  expect(cache.get(second, 'third')).toBe('cccc');
  cache.put(second, 0, 'huge', 'x'.repeat(100));
  expect(cache.get(second, 'huge')).toBeUndefined();
  release();
  now++;
  const third = cache.entry('pc', 'binding', 'grant', 'c');
  cache.put(third, 0, 'value', 'c');
  expect(cache.find('binding', 'b')).toBeUndefined();
});

it('epoch and history replacement fence old windows while retaining digest keyed bodies', () => {
  const cache = new RemoteSessionReadCache();
  const entry = cache.entry('pc', 'binding', 'grant', 's');
  expect(entry.epochGeneration).toBe(0);
  cache.setEpoch(entry, 'one');
  expect(entry.epochGeneration).toBe(0);
  cache.beginHistory(entry, '1');
  expect(entry.epochGeneration).toBe(0);
  const generation = entry.generation;
  cache.put(entry, generation, 'content', new Uint8Array([1, 2]));
  cache.put(entry, generation, 'window', { messages: [] });
  cache.beginHistory(entry, '2');
  expect(entry.epochGeneration).toBe(0);
  cache.put(entry, generation, 'window', { messages: ['late'] });
  expect(cache.get(entry, 'window')).toEqual({ messages: [] });
  expect(cache.beginHistory(entry, '1')).toBe(false);
  cache.setEpoch(entry, 'two');
  expect(entry.epochGeneration).toBe(1);
  expect(cache.get(entry, 'window')).toBeUndefined();
  expect(cache.get(entry, 'content')).toEqual(new Uint8Array([1, 2]));
});
