import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { useMessageRenderWindow } from '@/frontend/hooks/chat/useMessageRenderWindow';
import { getOlderLoadAction } from '@/frontend/hooks/chat/utils/messageHistoryWindowStrategy';

import type { ConversationHistoryView, ConversationMessage } from '../contracts';
import { createConversationReferences, ConversationReadError } from '../conversationState';
import type {
  HistoryCursor,
  HistoryPage,
  HistoryPosition,
  HistoryVersion,
  HistoryWindow,
  MessageRef,
  RemoteConversationSession,
} from './remoteContracts';
import { isVersionExpiredError, MAX_VERSION_EXPIRED_RETRIES, waitWithAbort } from './revisionRetry';

const RETIRED = new ConversationReadError({ code: 'retired', retry: 'none' });
const MAX_PAGING_VERSION_RECOVERIES = 2;
const EMPTY_MESSAGES: readonly ConversationMessage[] = [];
const subscribeNone = () => () => undefined;

/** The shared window view plus the installed revision the presenter reconciles against. */
export type RemoteConversationHistoryView = ConversationHistoryView & {
  installedVersion?: HistoryVersion;
};

/** Query owns one fixed window and its reads; a key change keeps display values while replacing that window. */
export function useConversationHistory(
  session: RemoteConversationSession | undefined,
  version: HistoryVersion | undefined,
  navigation?: { messageId: string; key: string; position?: HistoryPosition },
): RemoteConversationHistoryView {
  const queryClient = useQueryClient();
  const consumer = useId();
  const readRetired = useCallback(
    () => session?.state.getSnapshot().freshness.state === 'retired',
    [session],
  );
  const retired = useSyncExternalStore(
    session?.state.subscribe ?? subscribeNone,
    readRetired,
    readRetired,
  );
  const [latestKey, setLatestKey] = useState<string>();
  const [retryGeneration, setRetryGeneration] = useState(0);
  const around = navigation && navigation.key !== latestKey ? navigation.messageId : undefined;
  const navigationKey = navigation?.key;
  const previews = useMemo(() => {
    const read = () =>
      !retired && !around && session && session.state.getSnapshot().freshness.state !== 'retired'
        ? session.history.peekLatest?.()
        : undefined;
    let snapshot = read();
    return {
      getSnapshot: () => snapshot,
      subscribe: (listener: () => void) => {
        if (!session || retired || session.state.getSnapshot().freshness.state === 'retired') {
          return () => undefined;
        }
        const refresh = () => {
          snapshot = read();
          listener();
        };
        const unsubscribe = session.history.subscribePreview?.(refresh);
        // Close the render-to-subscribe gap, including Strict Mode's resubscription.
        refresh();
        return unsubscribe ?? (() => undefined);
      },
    };
  }, [session, retired, around]);
  const preview = useSyncExternalStore(previews.subscribe, previews.getSnapshot);
  const queryKey = useMemo(
    () =>
      [
        'conversation',
        session?.scope,
        session?.ref.sessionId,
        'history',
        consumer,
        version,
        around,
        navigationKey,
        retryGeneration,
        retired,
      ] as const,
    [session, consumer, version, around, navigationKey, retryGeneration, retired],
  );
  const extentKey = JSON.stringify([session?.scope, session?.ref.sessionId, around, navigationKey]);
  const recoveryKey = JSON.stringify([extentKey, version]);
  const pagingRecoveryRef = useRef<{ key: string; count: number }>({ key: '', count: 0 });
  useEffect(() => {
    pagingRecoveryRef.current = { key: recoveryKey, count: 0 };
  }, [recoveryKey]);
  const [retainedExtent, setRetainedExtent] = useState(() => ({
    key: extentKey,
    older: 0,
    newer: 0,
  }));
  let extent = retainedExtent;
  if (extent.key !== extentKey) {
    extent = { key: extentKey, older: 0, newer: 0 };
    setRetainedExtent(extent);
  }
  const readerKey = JSON.stringify(queryKey);
  const [owned, setOwned] = useState(() => ({
    key: readerKey,
    session,
    reader: createHistoryReader(session, around, version, extent, navigation?.position),
  }));
  let reader = owned.reader;
  if (owned.key !== readerKey || owned.session !== session) {
    reader = createHistoryReader(session, around, version, extent, navigation?.position);
    setOwned({ key: readerKey, session, reader });
  }
  useEffect(
    () => () => {
      reader.dispose();
      void queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.removeQueries({ queryKey, exact: true });
    },
    [queryClient, queryKey, reader],
  );
  const query = useInfiniteQuery({
    queryKey,
    enabled: Boolean(session && !retired),
    initialPageParam: undefined as HistoryCursor | undefined,
    queryFn: ({ pageParam, signal }) => reader.read(pageParam, signal),
    getNextPageParam: (value) => value.page.older,
    getPreviousPageParam: (value) => value.page.newer,
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    placeholderData: (previous, query) =>
      session && query?.queryKey[1] === session.scope && query.queryKey[2] === session.ref.sessionId
        ? previous
        : undefined,
  });
  const messages = useMemo(
    () =>
      query.data
        ? flattenHistory(query.data.pages.map((value) => value.page))
        : (preview?.items ?? []),
    [query.data, preview],
  );
  const displays = useMemo(() => messages.map((message) => message.display), [messages]);
  const renderWindow = useMessageRenderWindow(displays);
  const { hasNextPage, hasPreviousPage, isFetching, fetchNextPage, fetchPreviousPage } = query;
  const loadPage = useCallback(
    async (
      direction: 'older' | 'newer',
      fetchPage: typeof fetchNextPage | typeof fetchPreviousPage,
    ) => {
      const startKey = recoveryKey;
      const outcome = await fetchPage({ cancelRefetch: false });
      if (
        outcome.isError &&
        isVersionExpiredError(outcome.error) &&
        pagingRecoveryRef.current.key === startKey &&
        pagingRecoveryRef.current.count < MAX_PAGING_VERSION_RECOVERIES
      ) {
        pagingRecoveryRef.current.count += 1;
        extent[direction] += 1;
        setRetryGeneration((value) => value + 1);
      }
    },
    [extent, recoveryKey],
  );
  const loadOlder = useCallback(async () => {
    if (!around && getOlderLoadAction(renderWindow) === 'reveal') renderWindow.revealMore();
    else if (hasNextPage && !isFetching) await loadPage('older', fetchNextPage);
  }, [around, renderWindow, hasNextPage, isFetching, loadPage, fetchNextPage]);
  const loadNewer = useCallback(async () => {
    if (hasPreviousPage && !isFetching) await loadPage('newer', fetchPreviousPage);
  }, [hasPreviousPage, isFetching, loadPage, fetchPreviousPage]);
  const visibleStartIndex =
    retired || around ? 0 : Math.max(0, messages.length - renderWindow.visibleMessages.length);
  const visibleMessages = useMemo(
    () =>
      retired
        ? EMPTY_MESSAGES
        : around || visibleStartIndex === 0
          ? messages
          : messages.slice(visibleStartIndex),
    [around, messages, retired, visibleStartIndex],
  );
  let hiddenUserTurnCount = 0;
  if (!retired) {
    for (let index = 0; index < visibleStartIndex; index += 1) {
      if (messages[index]?.display.role === 'user') hiddenUserTurnCount += 1;
    }
  }
  return {
    dataKey: JSON.stringify([session?.scope, session?.ref.sessionId, around, navigationKey]),
    revision: version,
    readCitations: retired ? undefined : session?.history.readCitations,
    messages: visibleMessages,
    installedVersion: query.isPlaceholderData ? undefined : query.data?.pages[0]?.version,
    error: retired ? RETIRED : (query.error ?? undefined),
    isLoadingInitial: Boolean(
      session &&
      !retired &&
      (around
        ? query.isPending || query.isPlaceholderData
        : query.isPending && !messages.length && !preview?.complete),
    ),
    isRefreshing: Boolean(query.isFetching && (messages.length || preview?.complete)),
    isLoadingOlder: query.isFetchingNextPage,
    isLoadingNewer: query.isFetchingPreviousPage,
    hasOlderMessages: Boolean(query.hasNextPage || (!around && renderWindow.hasHiddenMessages)),
    hasUnfetchedOlderMessages: retired
      ? false
      : query.data
        ? Boolean(query.hasNextPage)
        : Boolean(preview?.hasOlderMessages),
    hiddenUserTurnCount,
    hasNewerMessages: Boolean(
      around && (!query.data || query.isPlaceholderData || query.hasPreviousPage),
    ),
    initialScrollTarget: around
      ? {
          messageId: around,
        }
      : navigation
        ? 'end'
        : undefined,
    loadOlder,
    loadNewer,
    retry: async () => {
      pagingRecoveryRef.current = { key: recoveryKey, count: 0 };
      setRetryGeneration((value) => value + 1);
    },
    ...(around ? { returnToLatest: () => setLatestKey(navigationKey) } : {}),
  };
}
export function flattenHistory(pages: readonly HistoryPage[]): ConversationMessage[] {
  const messages: ConversationMessage[] = [];
  const seen = new Set<string>();
  for (const page of pages.toReversed())
    for (const message of page.items) {
      if (!seen.has(message.key)) {
        seen.add(message.key);
        messages.push(message);
      }
    }
  return messages;
}

/** Query requests start read lifetimes lazily; construction during render never acquires resources. */
function createHistoryReader(
  session: RemoteConversationSession | undefined,
  around: string | undefined,
  version: HistoryVersion | undefined,
  extent: { older: number; newer: number },
  position: HistoryPosition | undefined,
) {
  let lifetime: AbortController | undefined;
  let window: HistoryWindow | undefined;
  const directions = new Map<HistoryCursor, 'older' | 'newer'>();
  const remember = (page: HistoryPage) => {
    if (page.older) directions.set(page.older, 'older');
    if (page.newer) directions.set(page.newer, 'newer');
  };
  return {
    async read(cursor: HistoryCursor | undefined, caller: AbortSignal) {
      caller.throwIfAborted();
      if (!session) throw new Error('Conversation session is not open');
      // A Query observer may reconnect after Strict Mode cleanup. Its next initial read owns a new lifetime.
      if (!lifetime) lifetime = new AbortController();
      const signal = AbortSignal.any([caller, lifetime.signal]);
      signal.throwIfAborted();
      if (!cursor) {
        const openWindow = async () => {
          if (around && session.history.openAround) {
            const target = createConversationReferences(
              session.scope,
              session.ref.sessionId,
            ).issue<MessageRef>('message', around);
            return position
              ? await session.history.openAround(target, signal, position)
              : await session.history.openAround(target, signal);
          }
          return await session.history.openLatest(signal);
        };
        let opened: HistoryWindow;
        let page: HistoryPage;
        for (let attempt = 0; ; attempt += 1) {
          opened = await openWindow();
          try {
            signal.throwIfAborted();
            // Rebuild the loaded depth with the new window's cursors, never the expired ones.
            page = { ...opened.initial };
            const items = [page.items];
            for (const direction of ['older', 'newer'] as const) {
              const requested = extent[direction];
              let loaded = 0;
              while (loaded < requested && page[direction]) {
                const next = await opened.read(page[direction]!, signal);
                signal.throwIfAborted();
                if (direction === 'older') items.unshift(next.items);
                else items.push(next.items);
                page[direction] = next[direction];
                loaded++;
              }
              extent[direction] = loaded;
            }
            page.items = items.flat();
            break;
          } catch (error) {
            opened.dispose();
            if (
              attempt < MAX_VERSION_EXPIRED_RETRIES &&
              !signal.aborted &&
              isVersionExpiredError(error)
            ) {
              await waitWithAbort(Math.min(500, 100 * (attempt + 1)), signal);
              continue;
            }
            throw error;
          }
        }
        window?.dispose();
        window = opened;
        remember(page);
        return { page, version };
      }
      if (!window) throw new Error('History window is not open');
      const page = await window.read(cursor, signal);
      signal.throwIfAborted();
      const direction = directions.get(cursor);
      if (direction) extent[direction]++;
      remember(page);
      return { page, version };
    },
    dispose() {
      lifetime?.abort();
      lifetime = undefined;
      window?.dispose();
      window = undefined;
    },
  };
}
