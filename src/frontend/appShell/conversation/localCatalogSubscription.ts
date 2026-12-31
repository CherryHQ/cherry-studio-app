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

type CatalogSubscription = {
  refs: number;
  disposed: boolean;
  timers: Map<string, PendingInvalidation>;
  pendingInFlight: Set<string>;
  unsubscribe?: () => void;
  unsubscribeCache?: () => void;
};

const catalogSubscriptions = new WeakMap<
  QueryClient,
  WeakMap<ConversationSource, CatalogSubscription>
>();

/**
 * Tracks cached local query snapshots that survived an unobserved window (`refs === 0`) so
 * standalone consumers without `ConversationProvider` fall back to the 30s staleness window.
 */
const unobservedCatalogSnapshots = new WeakMap<object, number>();

function matchesSourceRef(
  keyRef: ConversationSource['ref'] | undefined,
  sourceRef: ConversationSource['ref'],
): boolean {
  if (!keyRef || keyRef.kind !== sourceRef.kind) return false;
  if (sourceRef.kind === 'desktop') {
    return keyRef.kind === 'desktop' && keyRef.connectionId === sourceRef.connectionId;
  }
  if (sourceRef.kind === 'team') {
    return keyRef.kind === 'team' && keyRef.bindingId === sourceRef.bindingId;
  }
  return true;
}

function matchesCatalogQuery(
  query: { queryKey: readonly unknown[] },
  sourceRef: ConversationSource['ref'],
  scopeKey: string,
  changed?: 'agents' | 'sessions',
  changedAgent?: AgentRef,
) {
  const key = query.queryKey;
  if (key[0] !== 'conversation-catalog' || key[2] !== scopeKey) return false;
  const ref = key[1] as ConversationSource['ref'] | undefined;
  if (!matchesSourceRef(ref, sourceRef)) return false;
  if (changed && catalogEventKind(key[3]) !== changed) return false;
  if (changed === 'sessions' && changedAgent && key[3] === 'sessions' && key[4]) {
    return key[4] === changedAgent;
  }
  return true;
}

/**
 * Shares one catalog-change subscription per `(queryClient, source)` across local, desktop, and
 * Team sources: coalesces burst invalidations, preserves per-source cancellation policy (`team`
 * cancels in-flight refetches; `local`/`desktop` defer follow-up invalidations until in-flight
 * pagination settles), and marks unobserved local snapshots on last release.
 */
export function retainCatalogSubscription(queryClient: QueryClient, source: ConversationSource) {
  if (!source.catalog.subscribe) return () => {};
  let bySource = catalogSubscriptions.get(queryClient);
  if (!bySource) {
    bySource = new WeakMap();
    catalogSubscriptions.set(queryClient, bySource);
  }
  const scopeKey = source.catalog.cacheScope ?? source.scope;
  const isLocal = source.ref.kind === 'local';
  const isDesktop = source.ref.kind === 'desktop';
  const cancelRefetch = source.ref.kind === 'team';
  let entry = bySource.get(source);
  if (!entry) {
    const timers = new Map<string, PendingInvalidation>();
    const pendingInFlight = new Set<string>();
    const created: CatalogSubscription = { refs: 0, disposed: false, timers, pendingInFlight };
    if (!cancelRefetch) {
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
        if (created.disposed) return;
        // Desktop incremental sync already advanced its revision cursor, so run one follow-up
        // refetch even if a superseded mid-flight pagination read errored (e.g. stale cursor).
        if (!isDesktop && event.action.type === 'error') return;
        void queryClient.invalidateQueries(
          { queryKey: event.query.queryKey, exact: true },
          { cancelRefetch: false },
        );
      });
    }
    const invalidateMatched = (
      changed: 'agents' | 'sessions',
      changedAgent: AgentRef | undefined,
      refetchType?: 'active' | 'none',
    ) => {
      const predicate = (query: { queryKey: readonly unknown[] }) =>
        matchesCatalogQuery(query, source.ref, scopeKey, changed, changedAgent);
      if (refetchType === 'none') {
        void queryClient.invalidateQueries({ predicate, refetchType: 'none' });
        return;
      }
      if (!cancelRefetch) {
        for (const query of queryClient.getQueryCache().findAll({ predicate })) {
          if (query.state.fetchStatus !== 'idle') {
            pendingInFlight.add(query.queryHash);
          }
        }
      }
      void queryClient.invalidateQueries({ predicate }, { cancelRefetch });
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
      if (isLocal) pending.flush('none');
    }
    if (isLocal) {
      for (const query of queryClient
        .getQueryCache()
        .findAll({ predicate: (item) => matchesCatalogQuery(item, source.ref, scopeKey) })) {
        if (query.state.dataUpdatedAt > 0) {
          unobservedCatalogSnapshots.set(query, query.state.dataUpdatedAt);
        }
      }
    }
    if (bySource.get(source) === entry) bySource.delete(source);
  };
}

/** Retains the shared catalog-change subscription for local sources (used by `ConversationProvider`). */
export function retainLocalCatalogSubscription(
  queryClient: QueryClient,
  source: ConversationSource,
) {
  if (source.ref.kind !== 'local' || !source.catalog.subscribe) return () => {};
  return retainCatalogSubscription(queryClient, source);
}
