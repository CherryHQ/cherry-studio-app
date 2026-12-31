import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { CatalogCursor } from '../contracts';
import { useConversationSourceState } from '../ConversationSourceBoundary';
import { useRemoteConversationSource } from './useRemoteConversationSource';

export function useRemoteFollowups(
  sessionId: string | undefined,
  revision: string | undefined,
  enabled: boolean,
) {
  const source = useRemoteConversationSource();
  const { availability } = useConversationSourceState();
  const active = Boolean(
    enabled && sessionId && source.catalog.listFollowups && availability.state === 'enabled',
  );

  const cacheScope = source.catalog.cacheScope ?? source.scope;
  const query = useInfiniteQuery({
    queryKey: [
      'conversation-catalog',
      source.ref,
      cacheScope,
      'followups',
      sessionId ?? '',
      revision ?? '',
    ] as const,
    initialPageParam: undefined as CatalogCursor | undefined,
    queryFn: ({ pageParam, signal }) =>
      source.catalog.listFollowups!(sessionId!, pageParam, signal),
    getNextPageParam: (page) => page.next,
    enabled: active,
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey?.[2] === cacheScope &&
      previousQuery?.queryKey?.[4] === (sessionId ?? '')
        ? previousData
        : undefined,
    retry: false,
    staleTime: 2_000,
  });

  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const firstPage = query.data?.pages[0];
  const isCompleteSnapshot = Boolean(
    active && !query.isPlaceholderData && !query.isLoading && !query.hasNextPage && firstPage,
  );

  return {
    ...query,
    items,
    canSteer: firstPage?.canSteer,
    isCompleteSnapshot,
    isLoading: active && query.isLoading,
    isLoadMoreError: Boolean(
      active && query.isFetchNextPageError && query.hasNextPage && items.length > 0,
    ),
    isRefreshError: Boolean(
      active &&
      items.length > 0 &&
      (query.isRefetchError || (query.isError && !query.isFetchNextPageError)),
    ),
  };
}
