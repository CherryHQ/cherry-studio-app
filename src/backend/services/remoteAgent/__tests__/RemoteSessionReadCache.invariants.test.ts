import * as fc from 'fast-check';

import { fastCheckParams } from '@/shared/utils/__tests__/_fastCheck';

import { type ReadCacheEntry, RemoteSessionReadCache } from '../RemoteSessionReadCache';

const action = fc.oneof(
  fc.record({
    kind: fc.constant('put'),
    key: fc.integer({ min: 0, max: 2 }),
    size: fc.integer({ min: 1, max: 40 }),
  }),
  fc.record({ kind: fc.constant('stale'), index: fc.nat(44) }),
  fc.record({
    kind: fc.constantFrom('history', 'epoch', 'retain', 'release', 'idle', 'invalidate', 'clear'),
  }),
);
const steps = fc.array(
  fc.record({ sid: fc.constantFrom('s-1', 's-2', 's-3', 's-4', 's-5'), action }),
  { maxLength: 45, size: 'max' },
);

describe('RemoteSessionReadCache generation-fencing invariants', () => {
  it('preserves R1-R4 across generated mutation, eviction, and fencing sequences', () => {
    fc.assert(
      fc.property(steps, (actions) => {
        let clock = 1_000;
        const policy = {
          idleMs: 1_000,
          maxInactiveSessions: 3,
          maxBytes: 256,
          maxValueBytes: 128,
          concurrency: 4,
        };
        const cache = new RemoteSessionReadCache(policy, () => clock);

        const sessions = ['s-1', 's-2', 's-3', 's-4', 's-5'];
        const releases = new Map<string, (() => void)[]>();
        const staleHandles: { entry: ReadCacheEntry; generation: number; key: string }[] = [];
        const entriesWithEpoch = new WeakSet<ReadCacheEntry>();

        for (const [step, { sid, action }] of actions.entries()) {
          if (action.kind === 'put') {
            // Acquire or touch an entry and write a value at its current generation.
            const entry = cache.entry('conn-1', 'bind-1', 'grant-1', sid);
            const gen = entry.generation;
            const payload = 'x'.repeat(action.size);
            cache.put(entry, gen, `k-${action.key}`, payload);
          } else if (action.kind === 'history') {
            // Advance historyVersion monotonically and verify older versions are rejected (R2).
            const entry = cache.entry('conn-1', 'bind-1', 'grant-1', sid);
            const oldGen = entry.generation;
            const prevVersion = entry.historyVersion ? BigInt(entry.historyVersion) : 0n;
            const nextVersion = (prevVersion + 2n).toString();
            expect(cache.beginHistory(entry, nextVersion)).toBe(true);
            staleHandles.push({ entry, generation: oldGen, key: `stale-${step}` });

            // R2: an older version must be rejected without changing historyVersion or generation.
            const genAfterBump = entry.generation;
            const olderVersion = (prevVersion + 1n).toString();
            expect(cache.beginHistory(entry, olderVersion)).toBe(false);
            expect(entry.historyVersion).toBe(nextVersion);
            expect(entry.generation).toBe(genAfterBump);
          } else if (action.kind === 'stale' && staleHandles.length > 0) {
            // R1: writing with a stale generation must never insert into the cache.
            const stale = staleHandles[action.index % staleHandles.length]!;
            cache.put(stale.entry, stale.generation, stale.key, 'should-never-land');
            expect(cache.get(stale.entry, stale.key)).toBeUndefined();
          } else if (action.kind === 'epoch') {
            // Change epoch on an entry -> bumps generation and drops window/parts.
            const entry = cache.entry('conn-1', 'bind-1', 'grant-1', sid);
            const oldGen = entry.generation;
            const changesEpoch = entriesWithEpoch.has(entry);
            cache.setEpoch(entry, `epoch-${step}`);
            entriesWithEpoch.add(entry);
            expect(entry.generation).toBe(oldGen + (changesEpoch ? 1 : 0));
            if (changesEpoch) {
              const key = `epoch-stale-${step}`;
              cache.put(entry, oldGen, key, 'should-never-land');
              expect(cache.get(entry, key)).toBeUndefined();
            }
          } else if (action.kind === 'retain') {
            // Retain active reference; double-release must be idempotent.
            const entry = cache.entry('conn-1', 'bind-1', 'grant-1', sid);
            const release = cache.retain(entry);
            const list = releases.get(sid) ?? [];
            list.push(release);
            releases.set(sid, list);
          } else if (action.kind === 'release') {
            const list = releases.get(sid);
            const release = list?.pop();
            if (release) {
              release();
              release(); // idempotent second call must not underflow `active`
            }
          } else if (action.kind === 'idle') {
            // Advance clock past idleMs and verify retained entries stay findable (R4).
            clock += policy.idleMs + 100;
            for (const [retainedSid, list] of releases) {
              if (list.length > 0) {
                const found = cache.find('bind-1', retainedSid);
                expect(found?.active).toBe(list.length);
              }
            }
          } else if (action.kind === 'invalidate' || action.kind === 'clear') {
            if (action.kind === 'invalidate') cache.invalidate('conn-1', 'grant-1');
            else cache.clear();
            releases.clear();
            for (const s of sessions) expect(cache.find('bind-1', s)).toBeUndefined();
          }

          // R3: Check no active entry has negative active refcount and cached total respects maxBytes.
          let computedBytes = 0;
          for (const s of sessions) {
            const found = cache.find('bind-1', s);
            if (found) {
              expect(found.active).toBeGreaterThanOrEqual(0);
              for (const value of found.values.values()) {
                computedBytes += value.bytes;
              }
            }
          }
          expect(computedBytes).toBeLessThanOrEqual(policy.maxBytes);
        }

        cache.clear();
        for (const s of sessions) {
          expect(cache.find('bind-1', s)).toBeUndefined();
        }
      }),
      fastCheckParams(6151, 60),
    );
  });
});
