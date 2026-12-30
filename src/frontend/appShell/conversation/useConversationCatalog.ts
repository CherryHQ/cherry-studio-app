import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useSyncExternalStore } from 'react';

import type {
  AgentRef,
  CatalogCursor,
  CatalogPage,
  ConversationRef,
  ConversationListStatus,
} from './contracts';
import { useConversationSource, useConversationSourceState } from './ConversationSourceBoundary';
import {
  catalogEventKind,
  CATALOG_INVALIDATION_DELAY_MS,
  isUnobservedSnapshot,
  retainLocalCatalogSubscription,
} from './localCatalogSubscription';
const LOCAL_CATALOG_GC_TIME_MS = 30 * 60_000;
const SHARED_CATALOG_GC_TIME_MS = 5 * 60_000;
const SHARED_CATALOG_STALE_TIME_MS = 30_000;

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
            isUnobservedSnapshot(cachedQuery) ? SHARED_CATALOG_STALE_TIME_MS : Infinity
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
const emptySearchSupported = {
  getSnapshot: (): boolean => false,
  subscribe: () => () => {},
};

export function useConversationPreview(
  ref: ConversationRef,
  { includeDescendants = false }: { includeDescendants?: boolean } = {},
) {
  const source = useConversationSource();
  useConversationSourceState();
  const searchSupported = source.catalog.searchSupported ?? emptySearchSupported;
  useSyncExternalStore(
    searchSupported.subscribe,
    searchSupported.getSnapshot,
    searchSupported.getSnapshot,
  );
  const preview = source.catalog.previewSession?.(ref, { includeDescendants }) ?? {};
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
