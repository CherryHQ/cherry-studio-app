import type { ApiClient } from '@/shared/data/api/types';
import type { FileEntry } from '@/shared/data/types/file';
import type { LibraryFile } from '@/shared/data/types/fileLibrary';

import { fetchLibrarySearchPage, LIBRARY_SEARCH_MAX_LENGTH } from '../fileLibrarySearch';

function makeLibraryFile(id: string, name: string): LibraryFile {
  const entry = {
    id: `entry-${id}`,
    filename: name,
    mediaType: 'application/pdf',
    size: 1024,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  } as unknown as FileEntry;
  return {
    id,
    folderId: 'folder-1',
    name,
    entry,
    versionCount: 1,
  };
}

describe('fetchLibrarySearchPage', () => {
  test('queries /files/library with clamped search text, pagination cursor, and batched URI resolution', async () => {
    const fileA = makeLibraryFile('f1', 'Q4 Report.pdf');
    const fileB = makeLibraryFile('f2', 'Budget.xlsx');
    const get = jest.fn().mockResolvedValue({
      items: [fileA, fileB],
      nextCursor: 'cursor-2',
    });
    const apiClient = { get } as unknown as ApiClient;
    const resolveUris = jest.fn().mockResolvedValue([
      { previewUri: 'file:///thumb-a.png', uri: 'file:///a.pdf' },
      { previewUri: undefined, uri: 'file:///b.xlsx' },
    ]);
    const controller = new AbortController();
    const oversizedQuery = 'a'.repeat(LIBRARY_SEARCH_MAX_LENGTH + 40);

    const page = await fetchLibrarySearchPage(apiClient, resolveUris, {
      cursor: 'cursor-1',
      limit: 30,
      query: oversizedQuery,
      signal: controller.signal,
    });

    expect(get).toHaveBeenCalledWith('/files/library', {
      query: {
        cursor: 'cursor-1',
        limit: 30,
        search: 'a'.repeat(LIBRARY_SEARCH_MAX_LENGTH),
      },
      signal: controller.signal,
    });
    expect(resolveUris).toHaveBeenCalledWith([fileA.entry, fileB.entry]);
    expect(page).toEqual({
      items: [
        { file: fileA, previewUri: 'file:///thumb-a.png', uri: 'file:///a.pdf' },
        { file: fileB, previewUri: undefined, uri: 'file:///b.xlsx' },
      ],
      nextCursor: 'cursor-2',
    });
  });

  test('omits search param for recent loads and skips URI resolution when empty or aborted', async () => {
    const get = jest.fn().mockResolvedValue({ items: [] });
    const apiClient = { get } as unknown as ApiClient;
    const resolveUris = jest.fn();

    const controller = new AbortController();
    const emptyPage = await fetchLibrarySearchPage(apiClient, resolveUris, {
      limit: 10,
      signal: controller.signal,
    });
    expect(get).toHaveBeenCalledWith('/files/library', {
      query: { cursor: undefined, limit: 10 },
      signal: controller.signal,
    });
    expect(resolveUris).not.toHaveBeenCalled();
    expect(emptyPage).toEqual({ items: [], nextCursor: undefined });

    controller.abort();
    get.mockClear();
    const abortedPage = await fetchLibrarySearchPage(apiClient, resolveUris, {
      limit: 10,
      query: 'report',
      signal: controller.signal,
    });
    expect(get).not.toHaveBeenCalled();
    expect(abortedPage).toEqual({ items: [] });
  });

  test('aborts with the signal reason when cancelled while URI resolution is in flight', async () => {
    const fileA = makeLibraryFile('f1', 'Q4 Report.pdf');
    const get = jest.fn().mockResolvedValue({
      items: [fileA],
      nextCursor: 'cursor-2',
    });
    const apiClient = { get } as unknown as ApiClient;
    const uriLookup = Promise.withResolvers<Array<{ previewUri?: string; uri?: string }>>();
    const resolveUris = jest.fn().mockReturnValue(uriLookup.promise);
    const controller = new AbortController();

    const pagePromise = fetchLibrarySearchPage(apiClient, resolveUris, {
      limit: 30,
      query: 'report',
      signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort();
    uriLookup.resolve([{ uri: 'file:///a.pdf' }]);

    await expect(pagePromise).rejects.toBe(controller.signal.reason);
  });
});
