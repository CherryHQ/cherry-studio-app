import { useQueries } from '@tanstack/react-query';

import type { VideoIntent, VideoReview } from '@/shared/contracts/videos';

import { useBackendModule } from '../BackendProvider';
import { queryKeys } from '../queryKeys';

/** A candidate has immutable input and a fresh intent ID. Its local review is discarded
 * when the confirmation screen is gone. No review triggers the start command. */
export function useVideoReviews(intents: readonly VideoIntent[]) {
  const videos = useBackendModule('videos');
  const rows = useQueries({
    queries: intents.map(({ intentId, request }) => ({
      queryKey: queryKeys.jobs.videoReview(intentId),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        videos.review({ intentId, request }, signal),
      meta: { fileEntryIds: request.inputs.map((item) => item.fileId) },
      retry: false,
      gcTime: 0,
      networkMode: 'always' as const,
      staleTime: Infinity,
    })),
  });
  const checks = rows.some((row) => row.isPending || row.isFetching)
    ? undefined
    : rows.map((row): VideoReview =>
        row.error || !row.data ? { ok: false, code: 'VIDEO_REVIEW_FAILED' } : row.data,
      );
  return { checks, refresh: () => Promise.all(rows.map((row) => row.refetch())) };
}
