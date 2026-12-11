import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useCallback, useMemo, useRef, useState } from 'react';

import { queryKeys, useApiClient } from '@/frontend/data';
import { useMessageRenderWindow } from '@/frontend/hooks/chat/useMessageRenderWindow';
import { getOlderLoadAction } from '@/frontend/hooks/chat/utils/messageHistoryWindowStrategy';
import { messageWindowPolicy } from '@/frontend/hooks/chat/utils/messageWindowPolicy';
import type { AgentMessageView } from '@/shared/contracts/agent';
import {
  AGENT_SESSION_MESSAGES_MAX_LIMIT,
  type AgentSessionMessagePage,
  type ListAgentSessionMessagesQueryParams,
} from '@/shared/data/api/schemas/agentSessionMessages';
import { deepEqual } from '@/shared/utils/deepEqual';

export type AgentMessageHistoryWindow = {
  dataKey: string;
  error?: Error;
  hasNewerMessages: boolean;
  hasOlderMessages: boolean;
  hasUnfetchedOlderMessages: boolean;
  hiddenUserTurnCount: number;
  initialScrollTarget?: 'end' | { messageId: string };
  isLoadingInitial: boolean;
  isRefreshing: boolean;
  isLoadingOlder: boolean;
  isLoadingNewer: boolean;
  loadOlder: () => Promise<void>;
  loadNewer: () => Promise<void>;
  messages: readonly AgentMessageView[];
  returnToLatest?: () => void;
  retry: () => Promise<void>;
};

export type MessageNavigation = {
  messageId?: string;
  messageRequestId?: string;
  aroundMode?: 'exact';
  preparedPage?: AgentSessionMessagePage;
};

function flattenMessagePages(
  pages: readonly AgentSessionMessagePage[],
  deletedIds?: readonly string[],
): AgentMessageView[] {
  const messages: AgentMessageView[] = [];
  const seen = new Set<string>();
  const excluded = deletedIds?.length ? new Set(deletedIds) : undefined;
  for (let pageIndex = pages.length - 1; pageIndex >= 0; pageIndex -= 1) {
    const page = pages[pageIndex];
    for (let itemIndex = page.items.length - 1; itemIndex >= 0; itemIndex -= 1) {
      const message = page.items[itemIndex];
      if (!excluded?.has(message.id) && !seen.has(message.id)) {
        seen.add(message.id);
        messages.push(message);
      }
    }
  }
  return messages;
}

type MessageHistoryPageParam = ListAgentSessionMessagesQueryParams & {
  boundaryMessageId?: string;
};

type MessageHistoryData = InfiniteData<AgentSessionMessagePage, MessageHistoryPageParam> & {
  /** Committed deletions still present in cached server pages. */
  deletedIds?: readonly string[];
};

function deletedIdsInPages(
  pages: readonly AgentSessionMessagePage[],
  existing?: readonly string[],
  incoming?: readonly string[],
): string[] {
  if (!existing?.length && !incoming?.length) return [];
  const itemIds = new Set(pages.flatMap((page) => page.items.map((item) => item.id)));
  return [...new Set([...(existing ?? []), ...(incoming ?? [])])].filter((id) => itemIds.has(id));
}

function shareMessageHistory(previous: unknown, incoming: unknown): MessageHistoryData {
  const next = incoming as MessageHistoryData;
  const old = previous as MessageHistoryData | undefined;
  const survivingDeletedIds = deletedIdsInPages(next.pages, old?.deletedIds, next.deletedIds);
  const nextDeletedIds = survivingDeletedIds.length
    ? deepEqual(survivingDeletedIds, old?.deletedIds)
      ? old?.deletedIds
      : survivingDeletedIds
    : undefined;
  const deletionState = nextDeletedIds ? { deletedIds: nextDeletedIds } : {};
  if (!old) return { pages: next.pages, pageParams: next.pageParams, ...deletionState };

  const oldMessages = new Map<string, AgentMessageView>();
  for (const page of old.pages) {
    for (const item of page.items) {
      oldMessages.set(item.id, item);
    }
  }
  const pages = next.pages.map((page, index) => {
    const items = page.items.map((item) => {
      const match = oldMessages.get(item.id);
      return match && deepEqual(match, item) ? match : item;
    });
    const oldPage = old.pages[index];
    if (
      oldPage &&
      items.length === oldPage.items.length &&
      items.every((item, itemIndex) => item === oldPage.items[itemIndex]) &&
      oldPage.nextCursor === page.nextCursor &&
      oldPage.previousCursor === page.previousCursor
    )
      return oldPage;
    return { ...page, items };
  });
  const samePages =
    pages.length === old.pages.length && pages.every((page, index) => page === old.pages[index]);
  const pageParams = deepEqual(old.pageParams, next.pageParams) ? old.pageParams : next.pageParams;
  const sameDeletedIds = nextDeletedIds === old.deletedIds;
  return samePages && pageParams === old.pageParams && sameDeletedIds
    ? old
    : { pages: samePages ? old.pages : pages, pageParams, ...deletionState };
}

const pendingHeadResets = new WeakSet<MessageHistoryData>();

export function isHistoryWindowQueryFilter(filter: unknown): filter is { settledOnly: unknown } {
  return Boolean(filter && typeof filter === 'object' && 'settledOnly' in filter);
}

export function markDeletedMessagesInHistory(
  queryClient: QueryClient,
  sessionId: string,
  messageIds: readonly string[],
) {
  if (messageIds.length === 0) return;
  const prefix = queryKeys.agentSessions.messages(sessionId);
  for (const query of queryClient.getQueryCache().findAll({ queryKey: prefix })) {
    if (!isHistoryWindowQueryFilter(query.queryKey[prefix.length]) || !query.state.data) continue;
    const { queryKey } = query;
    const previous = queryClient.getQueryData<MessageHistoryData>(queryKey);
    const next = queryClient.setQueryData<MessageHistoryData>(
      queryKey,
      (data) => {
        if (!data) return data;
        const deletedIds = deletedIdsInPages(data.pages, data.deletedIds, messageIds);
        const headParam = data.pageParams[0];
        const invalidatedHeadId = headParam?.boundaryMessageId ?? headParam?.aroundMessageId;
        if (invalidatedHeadId && messageIds.includes(invalidatedHeadId)) {
          const excluded = new Set(deletedIds);
          const survivingPage = data.pages
            .find((page) => page.items.some((item) => !excluded.has(item.id)))
            ?.items.filter((item) => !excluded.has(item.id));
          // A centered page of twice the usual size covers the surviving head in both directions.
          const anchor = survivingPage?.[Math.floor(survivingPage.length / 2)];
          const replacement: MessageHistoryPageParam = anchor
            ? {
                aroundMessageId: anchor.id,
                boundaryMessageId: anchor.id,
                limit: messageWindowPolicy.initialFetchCount * 2,
              }
            : {};
          return { ...data, deletedIds, pageParams: [replacement, ...data.pageParams.slice(1)] };
        }
        return !deletedIds.length || deepEqual(deletedIds, data.deletedIds)
          ? data
          : { ...data, deletedIds };
      },
      { updatedAt: query.state.dataUpdatedAt },
    );
    if (previous && pendingHeadResets.has(previous) && next && next !== previous) {
      pendingHeadResets.add(next);
    }
  }
}

export function resetAgentMessageHistoryHead(queryClient: QueryClient, sessionId: string) {
  const prefix = queryKeys.agentSessions.messages(sessionId);
  for (const query of queryClient.getQueryCache().findAll({ queryKey: prefix })) {
    const filter = query.queryKey[prefix.length];
    if (
      !isHistoryWindowQueryFilter(filter) ||
      ('aroundMessageId' in filter && filter.aroundMessageId)
    )
      continue;

    // Infinite Query refetches as many pages as it currently holds. Keep the first page
    // visible during the branch change, but drop the old cursors before invalidation.
    const { queryKey } = query;
    // The first request can still be reading the previous branch before data exists.
    void queryClient.cancelQueries({ queryKey, exact: true });
    const head = queryClient.setQueryData<MessageHistoryData>(
      queryKey,
      (data) => data && { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) },
      { updatedAt: query.state.dataUpdatedAt },
    );
    if (head) pendingHeadResets.add(head);
  }
}

/**
 * One local transcript window, initially at either the live edge or a search result. The Query
 * cache is keyed by Session, so leaving and re-entering the chat shows the loaded pages again;
 * transcript changes invalidate them in place instead of replacing the window.
 */
export function useAgentMessageHistoryWindow(
  sessionId: string | undefined,
  navigation: MessageNavigation = {},
  {
    settledOnly = false,
    prepareAround,
  }: {
    settledOnly?: boolean;
    /** Runs once before the first window around a message is read, such as selecting its branch. */
    prepareAround?: (messageId: string) => Promise<void>;
  } = {},
): AgentMessageHistoryWindow {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const { messageId, messageRequestId, aroundMode } = navigation;
  const navigationKey = JSON.stringify([
    sessionId,
    messageId,
    messageRequestId,
    ...(aroundMode ? [aroundMode] : []),
  ]);
  const [latestNavigationKey, setLatestNavigationKey] = useState<string>();
  const isReturningToLatest = latestNavigationKey === navigationKey;
  const aroundMessageId = isReturningToLatest ? undefined : messageId;
  const isAroundMessage = Boolean(aroundMessageId);
  const dataKey = messageId
    ? `${navigationKey}:${isAroundMessage ? 'message' : 'latest'}`
    : (sessionId ?? '');
  const preparedPage =
    navigation.preparedPage &&
    (!aroundMode || navigation.preparedPage.items.some((item) => item.id === aroundMessageId))
      ? navigation.preparedPage
      : undefined;
  const initialPageParam: MessageHistoryPageParam = {
    aroundMessageId,
    ...(aroundMessageId && aroundMode ? { aroundMode } : {}),
  };
  const queryKey = useMemo(
    () =>
      [
        ...queryKeys.agentSessions.messages(sessionId ?? '__missing_session__'),
        {
          aroundMessageId,
          aroundMode,
          ...(aroundMessageId ? { messageRequestId } : {}),
          limit: messageWindowPolicy.initialFetchCount,
          settledOnly,
        },
      ] as const,
    [aroundMessageId, aroundMode, messageRequestId, sessionId, settledOnly],
  );
  // Preparing changes the transcript, which refetches this window; preparing again on that
  // refetch would loop and undo the reader's later choices.
  const preparedNavigationKey = useRef<string>(undefined);
  const query = useInfiniteQuery({
    enabled: Boolean(sessionId),
    getNextPageParam: (page: AgentSessionMessagePage): MessageHistoryPageParam | undefined =>
      page.nextCursor ? { cursor: page.nextCursor, direction: 'older' } : undefined,
    getPreviousPageParam: (page: AgentSessionMessagePage): MessageHistoryPageParam | undefined =>
      page.previousCursor
        ? { cursor: page.previousCursor, direction: 'newer', boundaryMessageId: page.items[0]?.id }
        : undefined,
    initialPageParam,
    ...(preparedPage && aroundMessageId
      ? { initialData: { pages: [preparedPage], pageParams: [initialPageParam] } }
      : {}),
    queryFn: async ({ pageParam: { boundaryMessageId, ...pageParam }, signal }) => {
      if (
        pageParam.aroundMessageId &&
        !boundaryMessageId &&
        !preparedPage &&
        preparedNavigationKey.current !== navigationKey
      ) {
        await prepareAround?.(pageParam.aroundMessageId);
        signal.throwIfAborted();
        preparedNavigationKey.current = navigationKey;
      }
      const fetchPage = async (queryParams: ListAgentSessionMessagesQueryParams) => {
        const page = await apiClient.get(
          `/agent-sessions/${sessionId ?? '__missing_session__'}/messages`,
          { query: queryParams, signal },
        );
        if (signal.aborted) throw new Error('Message history request cancelled');
        if (
          queryParams.aroundMode === 'exact' &&
          !page.items.some((item) => item.id === queryParams.aroundMessageId)
        )
          throw new Error('Exact message window does not contain its target.');
        return page;
      };

      const isLiveEdgeHeadRefetch = !pageParam.aroundMessageId && !pageParam.cursor;
      const previous = isLiveEdgeHeadRefetch
        ? queryClient.getQueryData<MessageHistoryData>(queryKey)
        : undefined;
      const isBranchReset = previous && pendingHeadResets.has(previous);
      const previousPage0 = previous?.pages[0];
      const anchorId = previousPage0?.items.at(-1)?.id;
      if (isBranchReset || !previousPage0 || !anchorId) {
        const page = await fetchPage({
          ...pageParam,
          limit: pageParam.limit ?? messageWindowPolicy.initialFetchCount,
          settledOnly,
        });
        if (isBranchReset) pendingHeadResets.delete(previous);
        return page;
      }

      const deletedSet = previous?.deletedIds?.length ? new Set(previous.deletedIds) : undefined;
      const isAnchorDeleted = Boolean(anchorId && deletedSet?.has(anchorId));
      const targetAnchorId = isAnchorDeleted
        ? previousPage0.items.findLast((item) => !deletedSet?.has(item.id))?.id
        : anchorId;
      if (isAnchorDeleted && previousPage0.nextCursor && !targetAnchorId) {
        return fetchPage({
          ...pageParam,
          limit: messageWindowPolicy.initialFetchCount,
          settledOnly,
        });
      }

      // Preserve loaded older messages in page 0 across live-edge refetches so settling turns
      // append to the tail without evicting older items from the head of the list.
      const initialLimit = Math.min(
        AGENT_SESSION_MESSAGES_MAX_LIMIT,
        previousPage0.items.length + messageWindowPolicy.initialFetchCount,
      );
      const maxScanItems = previousPage0.items.length + messageWindowPolicy.initialFetchCount * 2;
      const firstPage = await fetchPage({ ...pageParam, limit: initialLimit, settledOnly });
      if (!previousPage0.nextCursor && !firstPage.nextCursor) return firstPage;
      const collected: AgentMessageView[] = [];
      const seenIds = new Set<string>();
      const appendUnique = (items: readonly AgentMessageView[]) => {
        let added = 0;
        for (const item of items) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            collected.push(item);
            added += 1;
          }
        }
        return added;
      };

      appendUnique(firstPage.items);
      let lastPage = firstPage;
      let anchorIndex = collected.findIndex((item) => item.id === targetAnchorId);
      while (anchorIndex < 0 && lastPage.nextCursor && collected.length < maxScanItems) {
        const currentCursor = lastPage.nextCursor;
        const olderPage = await fetchPage({
          cursor: currentCursor,
          direction: 'older',
          limit: AGENT_SESSION_MESSAGES_MAX_LIMIT,
          settledOnly,
        });
        lastPage = olderPage;
        const added = appendUnique(olderPage.items);
        anchorIndex = collected.findIndex((item) => item.id === targetAnchorId);
        if (added === 0 || olderPage.nextCursor === currentCursor) {
          break;
        }
      }

      if (anchorIndex >= 0) {
        if (isAnchorDeleted && previousPage0.nextCursor) {
          return {
            items: collected,
            ...(lastPage.nextCursor ? { nextCursor: lastPage.nextCursor } : {}),
          };
        }
        const preservedItems = collected.slice(0, anchorIndex + 1);
        const hasOlderAfterAnchor =
          anchorIndex < collected.length - 1 || Boolean(lastPage.nextCursor);
        if (!hasOlderAfterAnchor) {
          return { items: preservedItems };
        }
        if (previousPage0.nextCursor) {
          return { items: preservedItems, nextCursor: previousPage0.nextCursor };
        }
      }

      if (
        initialLimit === messageWindowPolicy.initialFetchCount ||
        (!firstPage.nextCursor && firstPage.items.length <= messageWindowPolicy.initialFetchCount)
      ) {
        return firstPage;
      }
      return fetchPage({ ...pageParam, limit: messageWindowPolicy.initialFetchCount, settledOnly });
    },
    queryKey,
    structuralSharing: shareMessageHistory,
    staleTime: messageWindowPolicy.staleTimeMs,
    // Loaded pages outlive the page only while still fresh; past that a revisit refetches every
    // page anyway, so retaining a long transcript in memory buys nothing.
    gcTime: messageWindowPolicy.staleTimeMs,
  });
  const deletedIds = (query.data as MessageHistoryData | undefined)?.deletedIds;
  const allMessages = useMemo(
    () => flattenMessagePages(query.data?.pages ?? [], deletedIds),
    [deletedIds, query.data?.pages],
  );
  const { hasHiddenMessages, hiddenMessageCount, revealMore, visibleMessages } =
    useMessageRenderWindow(allMessages);
  const {
    fetchNextPage,
    fetchPreviousPage,
    hasNextPage,
    hasPreviousPage,
    isFetching,
    isFetchingNextPage,
    isFetchingPreviousPage,
    refetch,
  } = query;
  const loadOlder = useCallback(async () => {
    if (
      !isAroundMessage &&
      getOlderLoadAction({ hasHiddenMessages, hiddenMessageCount }) === 'reveal'
    ) {
      revealMore();
    } else if (hasNextPage && !isFetching) {
      await fetchNextPage({ cancelRefetch: false });
    }
  }, [
    fetchNextPage,
    hasHiddenMessages,
    hasNextPage,
    hiddenMessageCount,
    isAroundMessage,
    isFetching,
    revealMore,
  ]);
  const loadNewer = useCallback(async () => {
    if (hasPreviousPage && !isFetching) {
      await fetchPreviousPage({ cancelRefetch: false });
    }
  }, [fetchPreviousPage, hasPreviousPage, isFetching]);
  const returnToLatest = useCallback(() => {
    setLatestNavigationKey(navigationKey);
  }, [navigationKey]);
  const retry = useCallback(async () => {
    await refetch();
  }, [refetch]);

  const visibleStartIndex = isAroundMessage
    ? 0
    : Math.max(0, allMessages.length - visibleMessages.length);
  let hiddenUserTurnCount = 0;
  for (let index = 0; index < visibleStartIndex; index += 1) {
    if (allMessages[index]?.role === 'user') hiddenUserTurnCount += 1;
  }

  return {
    dataKey,
    error: query.error ?? undefined,
    // An initial target query has not established continuity with the live edge yet.
    hasNewerMessages: isAroundMessage && (!query.data || Boolean(hasPreviousPage)),
    hasOlderMessages: Boolean(hasNextPage || (!isAroundMessage && hasHiddenMessages)),
    hasUnfetchedOlderMessages: Boolean(hasNextPage),
    hiddenUserTurnCount,
    initialScrollTarget: aroundMessageId
      ? { messageId: aroundMessageId }
      : isReturningToLatest
        ? 'end'
        : undefined,
    isLoadingInitial: query.isLoading,
    isRefreshing: Boolean(
      isFetching && !isFetchingNextPage && !isFetchingPreviousPage && query.data,
    ),
    isLoadingOlder: isFetchingNextPage,
    isLoadingNewer: isFetchingPreviousPage,
    loadOlder,
    loadNewer,
    messages: isAroundMessage ? allMessages : visibleMessages,
    returnToLatest: isAroundMessage ? returnToLatest : undefined,
    retry,
  };
}

export const __testing = { flattenMessagePages };
