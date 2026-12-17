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

function catalogEventKind(keyKind: unknown): string | undefined {
  if (typeof keyKind !== 'string') return undefined;
  return keyKind === 'session-children' || keyKind === 'session-path' ? 'sessions' : keyKind;
}

type LocalCatalogSubscription = {
  refs: number;
  timers: Map<string, ReturnType<typeof setTimeout>>;
  unsubscribe?: () => void;
};

const localCatalogSubscriptions = new WeakMap<
  QueryClient,
  WeakMap<ConversationSource, LocalCatalogSubscription>
>();

/**
 * Shares one catalog-change subscription per local source so collapsed/unmounted queries stay
 * fresh indefinitely (`staleTime: Infinity`) until a real mutation marks them stale for next open.
 */
function retainLocalCatalogSubscription(queryClient: QueryClient, source: ConversationSource) {
  let bySource = localCatalogSubscriptions.get(queryClient);
  if (!bySource) {
    bySource = new WeakMap();
    localCatalogSubscriptions.set(queryClient, bySource);
  }
  let entry = bySource.get(source);
  if (!entry) {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const scopeKey = source.catalog.cacheScope ?? source.scope;
    const unsubscribe = source.catalog.subscribe?.((changed, changedAgent) => {
      const timerKey = `${changed}:${changedAgent ?? ''}`;
      if (timers.has(timerKey)) return;
      timers.set(
        timerKey,
        setTimeout(() => {
          timers.delete(timerKey);
          void queryClient.invalidateQueries({
            predicate: (query) => {
              const key = query.queryKey;
              if (key[0] !== 'conversation-catalog' || key[2] !== scopeKey) return false;
              const ref = key[1] as ConversationSource['ref'] | undefined;
              if (ref?.kind !== 'local') return false;
              if (catalogEventKind(key[3]) !== changed) return false;
              if (changed === 'sessions' && changedAgent && key[3] === 'sessions' && key[4]) {
                return key[4] === changedAgent;
              }
              return true;
            },
          });
        }, CATALOG_INVALIDATION_DELAY_MS),
      );
    });
    entry = { refs: 0, timers, unsubscribe };
    bySource.set(source, entry);
  }
  entry.refs += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.refs -= 1;
    if (entry.refs > 0) return;
    entry.unsubscribe?.();
    for (const timer of entry.timers.values()) clearTimeout(timer);
    entry.timers.clear();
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
  const query = useInfiniteQuery({
    queryKey,
    initialPageParam: undefined as CatalogCursor | undefined,
    queryFn: ({ pageParam, signal }) => read(pageParam, signal),
    getNextPageParam: (page) => page.next,
    enabled: active,
    retry: false,
    gcTime: isEventDrivenLocal ? Infinity : shared ? 5 * 60_000 : 0,
    staleTime: refetchInterval ? 0 : isEventDrivenLocal ? Infinity : shared ? 30_000 : 0,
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
