import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';

import { queryKeys, useApiClient, useBackendModule, useInfiniteQuery } from '@/frontend/data';
import { useAutoLoadNextPage } from '@/frontend/data/hooks';
import { useFileEntryPages } from '@/frontend/hooks/file';
import type { FileEntry } from '@/shared/data/types/file';
import type { AssetKind } from '@/shared/data/types/videoBoard';

import { assetKind, libraryAsset, type StudioAsset } from '../utils/assets';

type Source = 'library' | 'history';
type AssetItem = StudioAsset & {
  name: string;
  updatedAt: number;
  entry?: FileEntry;
  poster?: string;
};

export function useAssetGallery(source: Source, filter: AssetKind | 'all', search: string) {
  const local = useFileEntryPages({ enabled: source === 'library', search });
  const history = useInfiniteQuery('/creations', { enabled: source === 'history', limit: 20 });
  const page = source === 'library' ? local : history;
  const items = useMemo(() => {
    const available: AssetItem[] =
      source === 'library'
        ? local.entries.flatMap(({ entry, libraryFile, previewUri }) => {
            const asset = libraryAsset(entry);
            return asset
              ? [
                  {
                    ...asset,
                    entry,
                    poster: asset.media === 'audio' ? undefined : previewUri,
                    name: libraryFile?.name ?? entry.filename,
                    updatedAt: entry.updatedAt,
                  },
                ]
              : [];
          })
        : history.pages.flatMap((group) =>
            group.items.flatMap((creation) =>
              creation.files.output.map((fileId) => ({
                fileId,
                media: creation.kind,
                creationId: creation.id,
                name: creation.prompt || creation.modelId || creation.providerId,
                updatedAt: Date.parse(creation.createdAt),
              })),
            ),
          );
    return filter === 'all' ? available : available.filter((asset) => asset.media === filter);
  }, [filter, source, local.entries, history.pages]);
  useAutoLoadNextPage({
    needsMore: !page.isPlaceholderData && items.length < 6,
    hasNextPage: page.hasNext,
    isFetching: page.isLoadingMore,
    hasError: Boolean(page.error),
    progress: items,
    fetchNextPage: page.loadNext,
  });

  const api = useApiClient();
  const files = useBackendModule('file');
  // The paged library already resolves image thumbnails. History only has file identities.
  const pending = new Map(
    items
      .filter(
        (item) => !item.poster && item.media !== 'audio' && (!item.entry || item.media === 'video'),
      )
      .map((item) => [item.fileId, item.entry]),
  );
  const ids = [...pending.keys()];
  const previews = useQueries({
    queries: ids.map((id) => ({
      queryKey: queryKeys.files.mediaPreview(id),
      meta: { fileEntryIds: [id] },
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const entry = pending.get(id) ?? (await api.get(`/files/entries/${id}`, { signal }));
        if (!entry) return null;
        const kind = assetKind(entry.mediaType);
        if (kind !== 'image' && kind !== 'video') return null;
        return (await files.generatePreviewUri(entry)) ?? null;
      },
      networkMode: 'always' as const,
      retry: false,
      staleTime: Infinity,
    })),
  });
  const posters = new Map(ids.map((id, index) => [id, previews[index]?.data]));
  return { items, posters, page };
}
