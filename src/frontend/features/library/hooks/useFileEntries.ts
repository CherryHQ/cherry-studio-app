import { useCallback, useMemo } from 'react';

import { fileEntryPreviewKind } from '@/frontend/components/FileEntryPreview';
import { useAutoLoadNextPage } from '@/frontend/data/hooks';
import { type ResolvedFileEntry, useFileEntryPages } from '@/frontend/hooks/file';
import type { FileEntry } from '@/shared/data/types/file';

import { fileLibraryMinVisibleRows } from '../utils/constants';

export type FileLibraryFilter = 'all' | 'document' | 'image' | 'sharing';
export type FileLibraryEntry = ResolvedFileEntry;

/**
 * One cursor walk over a folder or the whole library, filtered by kind or
 * provenance client-side. An omitted folder spans the library; null selects
 * only root-level files.
 *
 * Within one folder scope (inside a folder, or across the library's root kind
 * filters), switching tabs filters what is already paged in without re-querying
 * or blanking the list.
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
