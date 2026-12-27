import { useQueries, useQuery } from '@tanstack/react-query';

import type { VideoSource } from '@/shared/contracts/videoEditing';
import type { VideoComposition } from '@/shared/data/types/videoEditing';

import { useBackendModule } from '../BackendProvider';
import { queryKeys } from '../queryKeys';

export function useVideoSources(fileIds: readonly string[]) {
  const editor = useBackendModule('videoEditing');
  const ids = [...new Set(fileIds)];
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: queryKeys.files.videoSource(id),
      queryFn: ({ signal }: { signal: AbortSignal }) => editor.inspect(id, signal),
      meta: { fileEntryIds: [id] },
      retry: false,
      networkMode: 'always' as const,
      staleTime: Infinity,
    })),
  });
  const sources = new Map<string, VideoSource>();
  const errors = new Map<string, Error>();
  results.forEach(({ data, error }, index) => {
    if (error) errors.set(ids[index], error);
    else if (data) sources.set(ids[index], data);
  });
  return {
    sources,
    errors,
    isLoading: results.some((result) => result.isPending),
    refresh: () => Promise.all(results.map((result) => result.refetch())),
  };
}

export function useVideoExportReview(input: VideoComposition) {
  const editor = useBackendModule('videoEditing');
  return useQuery({
    queryKey: queryKeys.files.videoExport(input),
    queryFn: ({ signal }) => editor.review(input, signal),
    meta: { fileEntryIds: input.clips.map((clip) => clip.fileId) },
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
}
