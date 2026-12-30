import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BackendProvider } from '@/frontend/data/BackendProvider';
import { DataApiProvider } from '@/frontend/data/DataApiProvider';
import { queryKeys } from '@/frontend/data/queryKeys';
import type { Backend } from '@/shared/contracts';
import type { ApiClient } from '@/shared/data/api/types';
import { FileEntrySchema, type FileEntry, type FileEntryId } from '@/shared/data/types/file';

import { useFileEntries, type FileLibraryFilter } from '../useFileEntries';

// Exercise the real classifier without loading native preview components.
jest.mock('@/frontend/components/FileEntryPreview', () =>
  jest.requireActual('@/frontend/components/FileEntryPreview/utils/fileEntryPresentation'),
);

const entry = FileEntrySchema.parse({
  createdAt: 1,
  filename: 'photo.png',
  id: '00000000-0000-4000-8000-000000000001',
  mediaType: 'image/png',
  provenance: 'imported',
  size: 128,
  updatedAt: 1,
});
const documentEntry = FileEntrySchema.parse({
  createdAt: 2,
  filename: 'notes.pdf',
  id: '00000000-0000-4000-8000-000000000002',
  mediaType: 'application/pdf',
  provenance: 'imported',
  size: 256,
  updatedAt: 2,
});
const generatedEntry = FileEntrySchema.parse({
  createdAt: 3,
  filename: 'generated.txt',
  id: '00000000-0000-4000-8000-000000000003',
  mediaType: 'text/plain',
  provenance: 'generated',
  size: 512,
  updatedAt: 3,
});
const libraryFile = (entry: FileEntry) => ({
  id: entry.id,
  name: entry.filename,
  folderId: null,
  entry,
  versionCount: 1,
});
const dataApi = {
  delete: jest.fn(),
  get: jest.fn(async () => ({ items: [entry, documentEntry].map(libraryFile) })),
  patch: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  subscribeChanges: (listener: (paths: readonly string[]) => void) => {
    fileChangeListeners.add(listener);
    return () => fileChangeListeners.delete(listener);
  },
} as unknown as jest.Mocked<ApiClient>;
const resolveUris = jest.fn(async (entries: readonly (typeof entry)[]) =>
  entries.map((item) => {
    const uri = `file:///documents/${item.filename}`;
    return { previewUri: item.mediaType.startsWith('image/') ? undefined : uri, uri };
  }),
);
let completePreview: ((uri: string | undefined) => void) | undefined;
const generatePreviewUri = jest.fn(
  async () =>
    await new Promise<string | undefined>((resolve) => {
      completePreview = resolve;
    }),
);
const fileChangeListeners = new Set<(paths: readonly string[]) => void>();
const backend = {
  file: {
    generatePreviewUri,
    resolveUris,
  },
} as unknown as Backend;

let latestResult: ReturnType<typeof useFileEntries> | undefined;
let observedResults: ReturnType<typeof useFileEntries>[];
let queryClient: QueryClient;
let renderer: ReactTestRenderer | undefined;

function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <BackendProvider backend={backend}>
        <DataApiProvider dataApi={dataApi}>{children}</DataApiProvider>
      </BackendProvider>
    </QueryClientProvider>
  );
}

function Probe(props: {
  enabled: boolean;
  filter?: FileLibraryFilter;
  folderId?: string | null;
  search?: string;
}) {
  const { enabled, filter = 'all', search } = props;
  const folderId = 'folderId' in props ? props.folderId : null;
  const result = useFileEntries(filter, { enabled, folderId, search });

  useEffect(() => {
    latestResult = result;
    observedResults.push(result);
  }, [result]);

  return null;
}

describe('useFileEntries', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    completePreview = undefined;
    latestResult = undefined;
    observedResults = [];
    queryClient = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity, retry: false, staleTime: 30_000 } },
    });
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
    queryClient.clear();
    jest.useRealTimers();
  });

  test('sharing partitions the same loaded pages by source while keeping exported images in the image tab', async () => {
    const exportedImage = FileEntrySchema.parse({
      ...entry,
      id: '00000000-0000-4000-8000-000000000010',
      provenance: 'document-export',
    });
    const exportedDocument = FileEntrySchema.parse({
      ...documentEntry,
      id: '00000000-0000-4000-8000-000000000011',
      provenance: 'document-export',
    });
    dataApi.get.mockResolvedValueOnce({
      items: [exportedImage, generatedEntry, exportedDocument, entry].map(libraryFile),
    });
    await act(async () => {
      renderer = create(
        <Providers>
          <Probe enabled filter="sharing" />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    await flushQueryNotifications();
    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([
      exportedImage.id,
      exportedDocument.id,
    ]);
    await act(async () => {
      renderer?.update(
        <Providers>
          <Probe enabled filter="image" />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([
      exportedImage.id,
      entry.id,
    ]);
    expect(dataApi.get).toHaveBeenCalledTimes(1);
  });

  test('keeps the loading state without fetching until data loading is enabled', async () => {
    await act(async () => {
      renderer = create(
        <Providers>
          <Probe enabled={false} />
        </Providers>,
      );
    });

    expect(dataApi.get).not.toHaveBeenCalled();
    expect(generatePreviewUri).not.toHaveBeenCalled();
    expect(resolveUris).not.toHaveBeenCalled();
    expect(latestResult?.entries).toEqual([]);
    expect(latestResult?.isLoading).toBe(true);

    await act(async () => {
      renderer?.update(
        <Providers>
          <Probe enabled />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    await flushQueryNotifications();

    expect(dataApi.get).toHaveBeenCalledTimes(1);
    expect(dataApi.get).toHaveBeenCalledWith('/files/library', {
      query: { cursor: undefined, limit: 30, folderId: null },
    });
    expect(resolveUris).toHaveBeenCalledTimes(1);
    expect(resolveUris).toHaveBeenCalledWith([entry, documentEntry]);
    expect(generatePreviewUri).toHaveBeenCalledTimes(1);
    expect(generatePreviewUri).toHaveBeenCalledWith(entry);
    expect(latestResult?.entries).toEqual([
      {
        entry,
        isPreviewLoading: true,
        libraryFile: libraryFile(entry),
        previewUri: undefined,
        uri: 'file:///documents/photo.png',
      },
      {
        entry: documentEntry,
        libraryFile: libraryFile(documentEntry),
        previewUri: 'file:///documents/notes.pdf',
        uri: 'file:///documents/notes.pdf',
      },
    ]);
    expect(latestResult?.isLoading).toBe(false);

    const pendingImage = latestResult?.entries[0];
    const stableDocument = latestResult?.entries[1];
    await act(async () => completePreview?.(`file:///cache/${entry.id}.webp`));
    await flushQueryNotifications();

    expect(latestResult?.entries[0]).toEqual({
      entry,
      libraryFile: libraryFile(entry),
      previewUri: `file:///cache/${entry.id}.webp`,
      uri: 'file:///documents/photo.png',
    });
    expect(latestResult?.entries[0]).not.toBe(pendingImage);
    expect(latestResult?.entries[1]).toBe(stableDocument);
  });

  test('generates previews for image media types with casing and parameters', async () => {
    const parameterizedImage = FileEntrySchema.parse({
      ...entry,
      mediaType: 'Image/PNG;charset=binary',
    });
    dataApi.get.mockResolvedValueOnce({ items: [parameterizedImage].map(libraryFile) });
    resolveUris.mockResolvedValueOnce([
      { previewUri: undefined, uri: 'file:///documents/photo.png' },
    ]);

    await act(async () => {
      renderer = create(
        <Providers>
          <Probe enabled />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    await flushQueryNotifications();

    expect(generatePreviewUri).toHaveBeenCalledWith(parameterizedImage);
    await act(async () => completePreview?.(`file:///cache/${entry.id}.webp`));
    await flushQueryNotifications();
    expect(latestResult?.entries[0].previewUri).toBe(`file:///cache/${entry.id}.webp`);
  });

  test('reuses fresh shared pages until a file write invalidates them', async () => {
    await act(async () => {
      renderer = create(
        <Providers>
          <Probe enabled />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    await flushQueryNotifications();
    expect(dataApi.get).toHaveBeenCalledTimes(1);

    await act(async () => renderer?.unmount());
    renderer = undefined;
    await act(async () => {
      renderer = create(
        <Providers>
          <Probe enabled />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    expect(dataApi.get).toHaveBeenCalledTimes(1);
    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([
      entry.id,
      documentEntry.id,
    ]);

    // Background generation finishes with only the app-wide bridge mounted.
    await act(async () => renderer?.update(<Providers>{null}</Providers>));
    dataApi.get.mockResolvedValueOnce({
      items: [generatedEntry, entry, documentEntry].map(libraryFile),
    });
    await act(async () => notifyFileChange(generatedEntry.id));
    expect(dataApi.get).toHaveBeenCalledTimes(1);

    await act(async () => {
      renderer?.update(
        <Providers>
          <Probe enabled />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    await flushQueryNotifications();

    expect(dataApi.get).toHaveBeenCalledTimes(2);
    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([
      generatedEntry.id,
      entry.id,
      documentEntry.id,
    ]);
  });

  test('refreshes mounted file pages without invalidating unchanged URI and preview queries', async () => {
    await act(async () => {
      renderer = create(
        <Providers>
          <Probe enabled />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    await flushQueryNotifications();
    await act(async () => completePreview?.(`file:///cache/${entry.id}.webp`));
    await flushQueryNotifications();

    const otherPageSizeKey = ['/files/library', { limit: 10 }] as const;
    queryClient.setQueryData(otherPageSizeKey, { items: [entry, documentEntry].map(libraryFile) });
    queryClient.setQueryData(queryKeys.files.uri(entry.id), `file:///documents/${entry.filename}`);
    const viewerTextKey = queryKeys.files.viewerText(
      documentEntry,
      `file:///documents/${documentEntry.filename}`,
    );
    queryClient.setQueryData(viewerTextKey, 'cached viewer text');
    const previewKeys = [
      queryKeys.files.uri(entry.id),
      queryKeys.files.previewUri(entry),
      queryKeys.files.previewUriPage([entry, documentEntry]),
      viewerTextKey,
    ];
    const previews = previewKeys.map((key) => queryClient.getQueryData(key));

    dataApi.get.mockResolvedValueOnce({
      items: [generatedEntry, entry, documentEntry].map(libraryFile),
    });
    await act(async () => notifyFileChange(generatedEntry.id));
    await flushQueryNotifications();
    await flushQueryNotifications();

    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([
      generatedEntry.id,
      entry.id,
      documentEntry.id,
    ]);
    expect(queryClient.getQueryState(otherPageSizeKey)?.isInvalidated).toBe(true);
    for (const [index, key] of previewKeys.entries()) {
      expect(queryClient.getQueryData(key)).toBe(previews[index]);
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
    }
    expect(generatePreviewUri).toHaveBeenCalledTimes(1);

    const rewrittenEntry = FileEntrySchema.parse({ ...generatedEntry, size: 1024 });
    dataApi.get.mockResolvedValueOnce({
      items: [rewrittenEntry, entry, documentEntry].map(libraryFile),
    });
    await act(async () => notifyFileChange(generatedEntry.id));
    await flushQueryNotifications();
    await flushQueryNotifications();
    expect(latestResult?.entries[0].entry).toEqual(rewrittenEntry);

    // Deletion uses the same notification, regardless of which workflow owns it.
    dataApi.get.mockResolvedValueOnce({ items: [documentEntry].map(libraryFile) });
    await act(async () => notifyFileChange(entry.id));
    await flushQueryNotifications();
    await flushQueryNotifications();
    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([documentEntry.id]);
  });

  test.each([false, true])(
    'keeps surviving files visible through consecutive deletions with a ready preview: %s',
    async (isPreviewReady) => {
      dataApi.get.mockResolvedValueOnce({
        items: [entry, documentEntry, generatedEntry].map(libraryFile),
      });
      await act(async () => {
        renderer = create(
          <Providers>
            <Probe enabled />
          </Providers>,
        );
      });
      await flushQueryNotifications();
      await flushQueryNotifications();
      if (isPreviewReady) {
        await act(async () => completePreview?.(`file:///cache/${entry.id}.webp`));
        await flushQueryNotifications();
      }

      const originalResolveUris = resolveUris.getMockImplementation()!;
      const pendingUriPages: (() => Promise<void>)[] = [];
      resolveUris.mockImplementation(
        (entries) =>
          new Promise((resolve) => {
            pendingUriPages.push(async () => resolve(await originalResolveUris(entries)));
          }),
      );
      observedResults = [];
      try {
        dataApi.get.mockResolvedValueOnce({ items: [entry, generatedEntry].map(libraryFile) });
        await act(async () => notifyFileChange(documentEntry.id));
        await flushQueryNotifications();
        await flushQueryNotifications();
        expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([
          entry.id,
          generatedEntry.id,
        ]);

        dataApi.get.mockResolvedValueOnce({ items: [entry].map(libraryFile) });
        await act(async () => notifyFileChange(generatedEntry.id));
        await flushQueryNotifications();
        await flushQueryNotifications();
        expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([entry.id]);

        // URI resolution is still pending; no intermediate render may blank the
        // surviving image or lose its original URI / already generated thumbnail.
        for (const result of observedResults) {
          expect(result.isLoading).toBe(false);
          expect(result.entries.find((item) => item.entry.id === entry.id)).toEqual({
            entry,
            ...(isPreviewReady ? {} : { isPreviewLoading: true }),
            libraryFile: libraryFile(entry),
            previewUri: isPreviewReady ? `file:///cache/${entry.id}.webp` : undefined,
            uri: 'file:///documents/photo.png',
          });
        }
        expect(observedResults.length).toBeGreaterThan(0);

        await act(async () => {
          for (const complete of pendingUriPages) await complete();
        });
        await flushQueryNotifications();
        expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([entry.id]);
        expect(generatePreviewUri).toHaveBeenCalledTimes(1);

        dataApi.get.mockResolvedValueOnce({ items: [].map(libraryFile) });
        await act(async () => notifyFileChange(entry.id));
        await flushFileChange();
        await act(async () => {
          for (const complete of pendingUriPages) await complete();
        });
        await flushQueryNotifications();
        expect(latestResult?.entries).toEqual([]);
        expect(latestResult?.isLoading).toBe(false);
      } finally {
        resolveUris.mockImplementation(originalResolveUris);
      }
    },
  );

  test('unsubscribes from file changes when the app provider unmounts', async () => {
    const pagesKey = ['/files/library', { limit: 30 }] as const;
    queryClient.setQueryData(pagesKey, { items: [].map(libraryFile) });
    await act(async () => {
      renderer = create(<Providers>{null}</Providers>);
    });
    await act(async () => renderer?.unmount());
    renderer = undefined;

    notifyFileChange(generatedEntry.id);
    expect(queryClient.getQueryState(pagesKey)?.isInvalidated).toBe(false);
  });

  test('refreshes an open draft and its detail even when the timestamp has not changed', async () => {
    let currentEntry = generatedEntry;
    let content = 'old content';
    let displayedText: string | undefined;
    const detailKey = [`/files/entries/${generatedEntry.id}`];
    const textKey = queryKeys.files.viewerText(generatedEntry, 'file:///draft.txt');
    const affectedPage = queryKeys.files.previewUriPage([generatedEntry, documentEntry]);
    const otherTextKey = queryKeys.files.viewerText(documentEntry, 'file:///notes.pdf');
    const readText = jest.fn(async () => content);
    function DraftProbe() {
      const detail = useQuery({ queryKey: detailKey, queryFn: async () => currentEntry });
      const text = useQuery({ queryKey: textKey, queryFn: readText, staleTime: Infinity });
      useEffect(() => {
        displayedText = text.data;
      }, [detail.data, text.data]);
      return null;
    }
    dataApi.get.mockImplementationOnce(async () => ({
      items: [currentEntry, documentEntry].map(libraryFile),
    }));
    queryClient.setQueryData(otherTextKey, 'unchanged');
    await act(async () => {
      renderer = create(
        <Providers>
          <DraftProbe />
          <Probe enabled />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    expect(displayedText).toBe('old content');
    expect(queryClient.getQueryData(affectedPage)).toBeDefined();
    expect(resolveUris).toHaveBeenCalledTimes(1);

    content = 'rewritten content';
    currentEntry = FileEntrySchema.parse({ ...generatedEntry, size: 1024 });
    dataApi.get.mockImplementationOnce(async () => ({
      items: [currentEntry, documentEntry].map(libraryFile),
    }));
    await act(async () => notifyFileChange(generatedEntry.id));
    await flushFileChange();

    expect(displayedText).toBe('rewritten content');
    expect(readText).toHaveBeenCalledTimes(2);
    expect(queryClient.getQueryData(detailKey)).toEqual(currentEntry);
    expect(resolveUris).toHaveBeenCalledTimes(2);
    expect(latestResult?.entries[0].entry).toEqual(currentEntry);
    expect(queryClient.getQueryState(otherTextKey)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryData(otherTextKey)).toBe('unchanged');
  });

  test.each(['entries', 'uris'] as const)(
    'exposes a failed %s load and recovers on retry',
    async (source) => {
      const error = new Error('File load failed');
      if (source === 'entries') dataApi.get.mockRejectedValueOnce(error);
      else resolveUris.mockRejectedValueOnce(error);
      await act(async () => {
        renderer = create(
          <Providers>
            <Probe enabled />
          </Providers>,
        );
      });
      await flushQueryNotifications();
      await flushQueryNotifications();

      expect(latestResult?.error).toBe(error);
      expect(latestResult?.entries).toEqual([]);
      expect(latestResult?.isLoading).toBe(false);
      const callsBeforeLoadMore = dataApi.get.mock.calls.length;
      await act(async () => latestResult?.loadMore());
      expect(dataApi.get).toHaveBeenCalledTimes(callsBeforeLoadMore);

      await act(async () => {
        await latestResult?.refresh();
      });
      await flushQueryNotifications();
      await flushQueryNotifications();
      expect(latestResult?.error).toBeUndefined();
      expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([
        entry.id,
        documentEntry.id,
      ]);
    },
  );

  test('keeps loaded entries and stops automatic pagination after a later page fails', async () => {
    const error = new Error('Next page failed');
    dataApi.get.mockResolvedValueOnce({
      items: [documentEntry].map(libraryFile),
      nextCursor: 'next',
    });
    dataApi.get.mockRejectedValueOnce(error);
    await act(async () => {
      renderer = create(
        <Providers>
          <Probe enabled />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    await flushQueryNotifications();
    expect(latestResult?.error).toBe(error);
    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([documentEntry.id]);
    await act(async () => latestResult?.loadMore());
    await flushQueryNotifications();
    expect(dataApi.get).toHaveBeenCalledTimes(2);
  });

  test('keeps the original image URI when preview generation returns no thumbnail', async () => {
    await act(async () => {
      renderer = create(
        <Providers>
          <Probe enabled />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    await flushQueryNotifications();
    expect(generatePreviewUri).toHaveBeenCalledWith(entry);
    expect(latestResult?.entries[0].isPreviewLoading).toBe(true);

    await act(async () => {
      completePreview?.(undefined);
    });
    await flushQueryNotifications();
    expect(latestResult?.entries[0].isPreviewLoading).toBeUndefined();

    await act(async () => latestResult?.refresh());
    await flushQueryNotifications();

    const imageItem = latestResult?.entries.find((item) => item.entry.id === entry.id);
    expect(imageItem?.previewUri).toBeUndefined();
    expect(imageItem?.uri).toBe('file:///documents/photo.png');
    expect(generatePreviewUri).toHaveBeenCalledTimes(1);
  });

  test('queries the full library without folderId when search is non-empty and applies the active filter', async () => {
    dataApi.get.mockResolvedValueOnce({
      items: [entry, documentEntry].map(libraryFile),
    });

    await act(async () => {
      renderer = create(
        <Providers>
          <Probe enabled filter="document" folderId="folder-1" search=" notes " />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    await flushQueryNotifications();

    expect(dataApi.get).toHaveBeenCalledWith('/files/library', {
      query: { cursor: undefined, limit: 30, search: 'notes' },
    });
    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([documentEntry.id]);
  });

  test('keeps previous entries visible while switching from a cross-library scope to an uncached root directory', async () => {
    let resolveFoldersPage: ((value: unknown) => void) | undefined;
    dataApi.get.mockResolvedValueOnce({ items: [entry].map(libraryFile) }).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFoldersPage = resolve;
        }) as ReturnType<ApiClient['get']>,
    );

    await act(async () => {
      renderer = create(
        <Providers>
          <Probe enabled folderId={undefined} />
        </Providers>,
      );
    });
    await flushQueryNotifications();
    await flushQueryNotifications();
    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([entry.id]);
    expect(latestResult?.isPlaceholderData).toBe(false);

    await act(async () => {
      renderer!.update(
        <Providers>
          <Probe enabled folderId={null} />
        </Providers>,
      );
    });
    await flushQueryNotifications();

    expect(latestResult?.isLoading).toBe(false);
    expect(latestResult?.isPlaceholderData).toBe(true);
    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([entry.id]);

    await act(async () => {
      resolveFoldersPage?.({ items: [documentEntry].map(libraryFile) });
    });
    await flushQueryNotifications();
    await flushQueryNotifications();

    expect(latestResult?.isLoading).toBe(false);
    expect(latestResult?.isPlaceholderData).toBe(false);
    expect(latestResult?.entries.map((item) => item.entry.id)).toEqual([documentEntry.id]);
  });
});

function notifyFileChange(entryId: FileEntryId) {
  for (const listener of fileChangeListeners)
    listener(['/files/library', `/files/entries/${entryId}`]);
}

/** One window lets DataApiProvider coalesce the change; the next lets the refetch it starts land. */
async function flushFileChange() {
  await flushQueryNotifications();
  await flushQueryNotifications();
}

async function flushQueryNotifications() {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(300);
  });
}
