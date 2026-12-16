import type { ResolvedFileUris } from '@/shared/contracts/file';
import type { ApiClient } from '@/shared/data/api/types';
import type { FileEntry } from '@/shared/data/types/file';
import type { LibraryFile } from '@/shared/data/types/fileLibrary';

export const LIBRARY_SEARCH_LIMIT = 30;
export const LIBRARY_RECENT_LIMIT = 10;
export const LIBRARY_SEARCH_MAX_LENGTH = 255;

export type FileLibrarySearchItem = {
  file: LibraryFile;
  previewUri: string | undefined;
  uri: string | undefined;
};

/**
 * Fetches one page of full-library results and resolves their local URIs in one batch.
 *
 * `GET /files/library` with `search` spans the entire library regardless of folder.
 */
export async function fetchLibrarySearchPage(
  apiClient: ApiClient,
  resolveUris: (entries: readonly FileEntry[]) => Promise<readonly ResolvedFileUris[]>,
  input: { cursor?: string; limit: number; query?: string; signal: AbortSignal },
): Promise<{ items: FileLibrarySearchItem[]; nextCursor?: string }> {
  if (input.signal.aborted) return { items: [] };
  const page = await apiClient.get('/files/library', {
    query: {
      cursor: input.cursor,
      limit: input.limit,
      ...(input.query !== undefined
        ? { search: input.query.slice(0, LIBRARY_SEARCH_MAX_LENGTH) }
        : {}),
    },
    signal: input.signal,
  });
  input.signal.throwIfAborted();
  const uris = page.items.length ? await resolveUris(page.items.map((item) => item.entry)) : [];
  input.signal.throwIfAborted();

  return {
    items: page.items.map((file, index) => ({
      file,
      previewUri: uris[index]?.previewUri,
      uri: uris[index]?.uri,
    })),
    nextCursor: page.nextCursor,
  };
}
