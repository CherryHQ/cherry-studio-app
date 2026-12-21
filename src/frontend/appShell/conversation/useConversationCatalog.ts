import { type QueryClient, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useSyncExternalStore } from 'react';

import type {
  AgentRef,
  CatalogCursor,
  CatalogPage,
  ConversationRef,
  ConversationListStatus,
  ConversationSource,
} from './contracts';
import { useConversationSource, useConversationSourceState } from './ConversationSourceBoundary';

const CATALOG_INVALIDATION_DELAY_MS = 300;
const LOCAL_CATALOG_GC_TIME_MS = 30 * 60_000;
const SHARED_CATALOG_GC_TIME_MS = 5 * 60_000;
const SHARED_CATALOG_STALE_TIME_MS = 30_000;

function catalogEventKind(keyKind: unknown): string | undefined {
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

export function useCatalog<T>(
  key: readonly string[],
  read: (cursor: CatalogCursor | undefined, signal: AbortSignal) => Promise<CatalogPage<T>>,
  enabled = true,
  options: { refetchInterval?: number | false } = {},
) {
  const kind = catalogEventKind(key[0]);
  const source = useConversationSource();
  const { availability } = useConversationSourceState();
  const queryClient = useQueryClient();
  const consumer = useId();
  // Workspace choices carry runtime refs. Metadata pages can survive a source release.
  const shared = kind !== 'workspaces';
  const isEventDrivenLocal =
    shared && source.ref.kind === 'local' && Boolean(source.catalog.subscribe);
  const queryKey = shared
    ? ['conversation-catalog', source.ref, source.catalog.cacheScope ?? source.scope, ...key]
    : ['conversation', source.scope, 'catalog', ...key, consumer];
  const serializedKey = JSON.stringify(queryKey);
  const agentKey = key[0] === 'sessions' ? key[1] : undefined;
  const retired =
    availability.state === 'disabled' &&
    ['retired', 'needs-repair', 'not-authorized'].includes(availability.reason);
  const active = enabled && availability.state === 'enabled';
  // Desktop-created conversations have no catalog notification; other catalogs own their policy.
  const refetchInterval =
    options.refetchInterval ??
    (source.ref.kind === 'desktop' && key[0] === 'sessions' ? 15_000 : false);
  const retainLongLocalCache = isEventDrivenLocal && (key[0] === 'agents' || key[0] === 'sessions');
  const query = useInfiniteQuery({
    queryKey,
    initialPageParam: undefined as CatalogCursor | undefined,
    queryFn: ({ pageParam, signal }) => read(pageParam, signal),
    getNextPageParam: (page) => page.next,
    enabled: active,
    retry: false,
    gcTime: retainLongLocalCache
      ? LOCAL_CATALOG_GC_TIME_MS
      : shared
        ? SHARED_CATALOG_GC_TIME_MS
        : 0,
    staleTime: refetchInterval
      ? 0
      : isEventDrivenLocal
        ? (cachedQuery) =>
            unobservedCatalogSnapshots.get(cachedQuery) === cachedQuery.state.dataUpdatedAt
              ? SHARED_CATALOG_STALE_TIME_MS
              : Infinity
        : shared
          ? SHARED_CATALOG_STALE_TIME_MS
          : 0,
    refetchInterval,
    refetchOnMount: isEventDrivenLocal ? true : 'always',
  });
  useEffect(() => {
    const key = JSON.parse(serializedKey) as unknown[];
    const release = () => {
      void queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.removeQueries({ queryKey: key, exact: true });
    };
    if (retired) {
      const retiredKey = shared ? key.slice(0, 3) : key;
      void queryClient.resetQueries({ queryKey: retiredKey });
      queryClient.removeQueries({
        queryKey: retiredKey,
        predicate: (entry) => entry.getObserversCount() === 0,
      });
    }
    // Query observers cancel only when the last reader exits; settled metadata stays cached.
    return shared ? undefined : release;
  }, [queryClient, serializedKey, retired, shared]);
  useEffect(() => {
    if (!isEventDrivenLocal) return;
    return retainLocalCatalogSubscription(queryClient, source);
  }, [isEventDrivenLocal, queryClient, source]);
  useEffect(() => {
    if (isEventDrivenLocal) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = source.catalog.subscribe?.((changed, changedAgent) => {
      if (changed !== kind) return;
      if (kind === 'sessions' && changedAgent && agentKey && agentKey !== changedAgent) return;
      timer ??= setTimeout(() => {
        timer = undefined;
        void queryClient.invalidateQueries(
          { queryKey: JSON.parse(serializedKey), exact: true },
          { cancelRefetch: source.ref.kind === 'team' },
        );
      }, CATALOG_INVALIDATION_DELAY_MS);
    });
    return () => {
      unsubscribe?.();
      clearTimeout(timer);
    };
  }, [agentKey, isEventDrivenLocal, source, kind, queryClient, serializedKey]);
  const items = useMemo(
    () => (retired ? [] : (query.data?.pages.flatMap((page) => page.items) ?? [])),
    [query.data, retired],
  );
  return {
    ...query,
    // A disabled source can still have an unsettled read, but cannot report active loading.
    isLoading: active && query.isLoading,
    isCachedCatalog:
      source.ref.kind === 'desktop' &&
      availability.state === 'disabled' &&
      !retired &&
      !!query.data,
    data: retired ? undefined : query.data,
    items,
  };
}

export function useConversationAgents(enabled = true) {
  const { catalog } = useConversationSource();
  return useCatalog(['agents'], catalog.listAgents, enabled);
}

export function useResolvedConversationAgent(agentId?: string, fallbackToFirst = true) {
  const agents = useConversationAgents();
  const { fetchNextPage, hasNextPage, isFetching, isError, items } = agents;
  const agent = agentId
    ? items.find((item) => item.id === agentId)
    : fallbackToFirst
      ? items[0]
      : undefined;
  useEffect(() => {
    if (agentId && !agent && hasNextPage && !isFetching && !isError)
      void fetchNextPage({ cancelRefetch: false });
  }, [agentId, agent, fetchNextPage, hasNextPage, isFetching, isError]);
  return { agent, agents };
}
export function useConversationSessions(
  agent?: AgentRef,
  enabled = true,
  { includeBranches = false }: { includeBranches?: boolean } = {},
) {
  const { catalog } = useConversationSource();
  return useCatalog(
    ['sessions', agent ?? '', includeBranches ? 'all' : 'roots'],
    (cursor, signal) => catalog.listSessions({ agent, includeBranches }, cursor, signal),
    enabled,
  );
}
export function useConversationSessionChildren(parent: ConversationRef, enabled = true) {
  const { catalog } = useConversationSource();
  return useCatalog(
    ['session-children', parent.sessionId],
    (cursor, signal) => catalog.listSessionChildren!(parent, cursor, signal),
    enabled && Boolean(catalog.listSessionChildren),
  );
}
export function useConversationSessionPath(sessionId?: string, enabled = true) {
  const source = useConversationSource();
  return useCatalog(
    ['session-path', sessionId ?? ''],
    async (_cursor, signal) => ({
      items: await source.catalog.readSessionPath!(
        { source: source.ref, sessionId: sessionId! },
        signal,
      ),
    }),
    enabled && Boolean(sessionId && source.catalog.readSessionPath),
  );
}
export function useConversationWorkspaces(agent?: AgentRef) {
  const { catalog } = useConversationSource();
  return useCatalog(
    ['workspaces', agent ?? ''],
    (cursor, signal) =>
      agent && catalog.listWorkspaces
        ? catalog.listWorkspaces(agent, cursor, signal)
        : Promise.resolve({ items: [] }),
    Boolean(agent && catalog.listWorkspaces),
  );
}

const emptyStatus = {
  getSnapshot: (): ConversationListStatus | undefined => undefined,
  subscribe: () => () => {},
};

export function useConversationPreview(
  ref: ConversationRef,
  { includeDescendants = false }: { includeDescendants?: boolean } = {},
) {
  const source = useConversationSource();
  const preview = useMemo(
    () => source.catalog.previewSession?.(ref, { includeDescendants }) ?? {},
    [source, ref, includeDescendants],
  );
  const state = preview.status ?? emptyStatus;
  const status = useSyncExternalStore(state.subscribe, state.getSnapshot, state.getSnapshot);
  return { ...preview, status };
}

export function useConversationAgentStatus(ref: AgentRef, enabled: boolean) {
  const source = useConversationSource();
  const state = useMemo(
    () => (enabled ? source.catalog.previewAgent?.(ref) : undefined) ?? emptyStatus,
    [source, ref, enabled],
  );
  return useSyncExternalStore(state.subscribe, state.getSnapshot, state.getSnapshot);
}
