import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useSyncExternalStore } from 'react';

import type {
  AgentRef,
  Availability,
  CatalogCursor,
  CatalogPage,
  ConversationListStatus,
  ConversationPreview,
  ConversationRef,
  ConversationSource,
  Readable,
} from './contracts';
import { useConversationSource, useConversationSourceState } from './ConversationSourceBoundary';
import {
  catalogEventKind,
  isUnobservedSnapshot,
  retainCatalogSubscription,
} from './localCatalogSubscription';
const LOCAL_CATALOG_GC_TIME_MS = 30 * 60_000;
const SHARED_CATALOG_GC_TIME_MS = 5 * 60_000;
const SHARED_CATALOG_STALE_TIME_MS = 30_000;
const emptyPreview: ConversationPreview = {};
const emptyStatus: Readable<ConversationListStatus | undefined> = {
  getSnapshot: () => undefined,
  subscribe: () => () => {},
};
const emptyBoolean: Readable<boolean> = {
  getSnapshot: () => false,
  subscribe: () => () => {},
};
const emptyNumber: Readable<number> = {
  getSnapshot: () => 0,
  subscribe: () => () => {},
};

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
  const retired =
    availability.state === 'disabled' &&
    ['retired', 'needs-repair', 'not-authorized'].includes(availability.reason);
  const active = enabled && availability.state === 'enabled';
  const incrementalSyncStore =
    source.ref.kind === 'desktop' && key[0] === 'sessions'
      ? (source.catalog.incrementalSyncActive ?? emptyBoolean)
      : emptyBoolean;
  const isIncrementalSyncActive = useSyncExternalStore(
    incrementalSyncStore.subscribe,
    incrementalSyncStore.getSnapshot,
    incrementalSyncStore.getSnapshot,
  );
  // Desktop-created conversations fall back to periodic polling only when incremental catalog sync is inactive.
  const refetchInterval =
    options.refetchInterval ??
    (source.ref.kind === 'desktop' && key[0] === 'sessions' && !isIncrementalSyncActive
      ? 15_000
      : false);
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
    if (!shared || !source.catalog.subscribe) return;
    return retainCatalogSubscription(queryClient, source);
  }, [queryClient, shared, source]);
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

function readConversationPreview(
  source: ConversationSource,
  ref: ConversationRef,
  includeDescendants: boolean,
  availability: Availability,
  _actionsRevision: number,
): ConversationPreview {
  const next = source.catalog.previewSession?.(ref, { includeDescendants });
  if (!next) return emptyPreview;
  if (availability.state === 'disabled' && source.ref.kind === 'desktop') {
    return {
      ...(next.status ? { status: next.status } : {}),
      ...(next.rename ? { rename: { ...next.rename, availability } } : {}),
      ...(next.pin ? { pin: { ...next.pin, availability } } : {}),
      ...(next.setCompleted ? { setCompleted: { ...next.setCompleted, availability } } : {}),
      ...(next.remove ? { remove: { ...next.remove, availability } } : {}),
    };
  }
  return next;
}

export function useConversationPreview(
  ref: ConversationRef,
  { includeDescendants = false }: { includeDescendants?: boolean } = {},
) {
  const source = useConversationSource();
  const { availability } = useConversationSourceState();
  const actionsRevisionStore = source.catalog.sessionActionsRevision ?? emptyNumber;
  const actionsRevision = useSyncExternalStore(
    actionsRevisionStore.subscribe,
    actionsRevisionStore.getSnapshot,
    actionsRevisionStore.getSnapshot,
  );
  const preview = useMemo(
    () => readConversationPreview(source, ref, includeDescendants, availability, actionsRevision),
    [actionsRevision, availability, includeDescendants, ref, source],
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
