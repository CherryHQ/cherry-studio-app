import { useCallback, useMemo } from 'react';

import { fileEntryPreviewKind } from '@/frontend/components/FileEntryPreview';
import { useAutoLoadNextPage } from '@/frontend/data/hooks';
import { type ResolvedFileEntry, useFileEntryPages } from '@/frontend/hooks/file';
import type { FileEntry } from '@/shared/data/types/file';

import { fileLibraryMinVisibleRows } from '../utils/constants';

export type FileLibraryFilter = 'all' | 'document' | 'image' | 'sharing';
export type FileLibraryEntry = ResolvedFileEntry;

/**
 * One cursor walk over every file, filtered by kind or provenance client-side.
 * An omitted folder spans the library; null selects only root-level files.
 *
 * The tabs are a filter over what is already on screen, not separate
 * lists: switching them must not re-query, must not blank the results, and must
 * carry the pages the previous tab already paged in. That rules out putting the
 * filter in the DataApi query — it would key independent page stacks that
 * cannot share a thing.
 */
export function useFileEntries(
  filter: FileLibraryFilter,
  { enabled, folderId, search }: { enabled: boolean; folderId?: string | null; search?: string },
) {
  const query = useFileEntryPages({ enabled, folderId, search });
  const loadNext = query.loadNext;
  const entries = useMemo(
    () =>
      filter === 'all'
        ? query.entries
        : query.entries.filter((item) =>
            filter === 'sharing'
              ? item.entry.provenance === 'document-export'
              : entryKind(item.entry) === filter,
          ),
    [filter, query.entries],
  );

  // Fill sparse filters even when there are too few rows to reach the ordinary scroll trigger.
  useAutoLoadNextPage({
    needsMore: enabled && entries.length < fileLibraryMinVisibleRows,
    hasNextPage: query.hasNext,
    isFetching: query.isLoadingMore,
    hasError: Boolean(query.error),
    progress: query.entries,
    fetchNextPage: loadNext,
  });
  const loadMore = useCallback(() => {
    if (enabled && !query.error) {
      void loadNext();
    }
  }, [enabled, loadNext, query.error]);

  return {
    entries,
    error: query.error,
    isLoading: query.isLoading,
    isLoadingMore: query.isLoadingMore,
    isPlaceholderData: query.isPlaceholderData,
    loadMore,
    refresh: query.refresh,
  };
}

/** Image is the only positive class; a document is everything else. */
function entryKind(entry: FileEntry): FileLibraryFilter {
  return fileEntryPreviewKind(entry) === 'image' ? 'image' : 'document';
}
