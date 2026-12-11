import { useEffect, useEffectEvent } from 'react';

/** Advances one page at a time until the consumer has enough data or the query stops. */
export function useAutoLoadNextPage({
  needsMore,
  hasNextPage,
  isFetching,
  hasError,
  progress,
  fetchNextPage,
}: {
  needsMore: boolean;
  hasNextPage: boolean;
  isFetching: boolean;
  hasError: boolean;
  progress: unknown;
  fetchNextPage: () => unknown;
}) {
  const load = useEffectEvent(fetchNextPage);
  useEffect(() => {
    if (needsMore && hasNextPage && !isFetching && !hasError) void load();
  }, [hasError, hasNextPage, isFetching, needsMore, progress]);
}
