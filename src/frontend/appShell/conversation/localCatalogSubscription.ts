import type { QueryClient } from '@tanstack/react-query';

import type { AgentRef, ConversationSource } from './contracts';

export const CATALOG_INVALIDATION_DELAY_MS = 300;
export function isUnobservedSnapshot(query: { state: { dataUpdatedAt: number } }) {
  return unobservedCatalogSnapshots.get(query) === query.state.dataUpdatedAt;
}

export function catalogEventKind(keyKind: unknown): string | undefined {
  if (typeof keyKind !== 'string') return undefined;
  return keyKind === 'session-children' || keyKind === 'session-path' ? 'sessions' : keyKind;
}

type PendingInvalidation = {
  timer: ReturnType<typeof setTimeout>;
  flush: (refetchType?: 'active' | 'none') => void;
};

type LocalCatalogSubscription = {
  refs: number;
  disposed: boolean;
  timers: Map<string, PendingInvalidation>;
  pendingInFlight: Set<string>;
  unsubscribe?: () => void;
  unsubscribeCache?: () => void;
};

const localCatalogSubscriptions = new WeakMap<
  QueryClient,
  WeakMap<ConversationSource, LocalCatalogSubscription>
>();

/**
 * Tracks cached local query snapshots that survived an unobserved window (`refs === 0`) so
 * standalone consumers without `ConversationProvider` fall back to the 30s staleness window.
 */
const unobservedCatalogSnapshots = new WeakMap<object, number>();

function matchesLocalCatalogQuery(
  query: { queryKey: readonly unknown[] },
  scopeKey: string,
  changed?: 'agents' | 'sessions',
  changedAgent?: AgentRef,
) {
  const key = query.queryKey;
  if (key[0] !== 'conversation-catalog' || key[2] !== scopeKey) return false;
  const ref = key[1] as ConversationSource['ref'] | undefined;
  if (ref?.kind !== 'local') return false;
  if (changed && catalogEventKind(key[3]) !== changed) return false;
  if (changed === 'sessions' && changedAgent && key[3] === 'sessions' && key[4]) {
    return key[4] === changedAgent;
  }
  return true;
}

/**
 * Shares one catalog-change subscription per local source so collapsed/unmounted queries stay
 * fresh indefinitely (`staleTime: Infinity`) while observed, without cancelling in-flight
 * pagination or losing pending invalidations when the last subscriber releases.
 */
export function retainLocalCatalogSubscription(
  queryClient: QueryClient,
  source: ConversationSource,
) {
  if (source.ref.kind !== 'local' || !source.catalog.subscribe) return () => {};
  let bySource = localCatalogSubscriptions.get(queryClient);
  if (!bySource) {
    bySource = new WeakMap();
    localCatalogSubscriptions.set(queryClient, bySource);
  }
  const scopeKey = source.catalog.cacheScope ?? source.scope;
  let entry = bySource.get(source);
  if (!entry) {
    const timers = new Map<string, PendingInvalidation>();
    const pendingInFlight = new Set<string>();
    const created: LocalCatalogSubscription = { refs: 0, disposed: false, timers, pendingInFlight };
    created.unsubscribeCache = queryClient.getQueryCache().subscribe((event) => {
      if (pendingInFlight.size === 0) return;
      if (event.type === 'removed') {
        pendingInFlight.delete(event.query.queryHash);
        return;
      }
      if (event.type !== 'updated') return;
      const hash = event.query.queryHash;
      if (!pendingInFlight.has(hash) || event.query.state.fetchStatus !== 'idle') return;
      pendingInFlight.delete(hash);
      if (created.disposed || event.action.type === 'error') return;
      void queryClient.invalidateQueries(
        { queryKey: event.query.queryKey, exact: true },
        { cancelRefetch: false },
      );
    });
    const invalidateMatched = (
      changed: 'agents' | 'sessions',
      changedAgent: AgentRef | undefined,
      refetchType?: 'active' | 'none',
    ) => {
      const predicate = (query: { queryKey: readonly unknown[] }) =>
        matchesLocalCatalogQuery(query, scopeKey, changed, changedAgent);
      if (refetchType === 'none') {
        void queryClient.invalidateQueries({ predicate, refetchType: 'none' });
        return;
      }
      for (const query of queryClient.getQueryCache().findAll({ predicate })) {
        if (query.state.fetchStatus !== 'idle') {
          pendingInFlight.add(query.queryHash);
        }
      }
      void queryClient.invalidateQueries({ predicate }, { cancelRefetch: false });
    };
    created.unsubscribe = source.catalog.subscribe((changed, changedAgent) => {
      const broadKey = `${changed}:`;
      if (changedAgent && timers.has(broadKey)) return;
      if (!changedAgent) {
        for (const [key, pending] of timers) {
          if (key.startsWith(broadKey) && key !== broadKey) {
            clearTimeout(pending.timer);
            timers.delete(key);
          }
        }
      }
      const timerKey = `${changed}:${changedAgent ?? ''}`;
      if (timers.has(timerKey)) return;
      const flush = (refetchType?: 'active' | 'none') => {
        invalidateMatched(changed, changedAgent, refetchType);
      };
      const timer = setTimeout(() => {
        timers.delete(timerKey);
        flush();
      }, CATALOG_INVALIDATION_DELAY_MS);
      timers.set(timerKey, { timer, flush });
    });
    entry = created;
    bySource.set(source, entry);
  }
  entry.refs += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.refs -= 1;
    if (entry.refs > 0) return;
    entry.disposed = true;
    entry.unsubscribe?.();
    entry.unsubscribeCache?.();
    entry.pendingInFlight.clear();
    const pendingInvalidations = [...entry.timers.values()];
    entry.timers.clear();
    for (const pending of pendingInvalidations) {
      clearTimeout(pending.timer);
      pending.flush('none');
    }
    for (const query of queryClient
      .getQueryCache()
      .findAll({ predicate: (item) => matchesLocalCatalogQuery(item, scopeKey) })) {
      if (query.state.dataUpdatedAt > 0) {
        unobservedCatalogSnapshots.set(query, query.state.dataUpdatedAt);
      }
    }
    if (bySource.get(source) === entry) bySource.delete(source);
  };
}
