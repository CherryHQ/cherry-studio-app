import {
  InfiniteQueryObserver,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  useQuery,
} from '@tanstack/react-query';
import { Image as ExpoImage } from 'expo-image';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { Backend } from '@/shared/contracts';
import type { ResolvedFile } from '@/shared/contracts/file';
import type { ApiClient } from '@/shared/data/api/types';
import { FileEntrySchema } from '@/shared/data/types/file';
import type { Painting } from '@/shared/data/types/painting';

import { BackendProvider } from '../BackendProvider';
import { DataApiProvider } from '../DataApiProvider';
import { resolvedPaintingFilesQueryOptions, usePaintingOutputs } from '../paintings/usePaintings';
import { fileQueryKeys } from '../queryKeys/files';

jest.mock('expo-image', () => ({ Image: { loadAsync: jest.fn() } }));

const file: ResolvedFile = {
  entry: FileEntrySchema.parse({
    id: '00000000-0000-7000-8000-000000000001',
    filename: 'generated.png',
    mediaType: 'image/png',
    provenance: 'generated',
    size: 1024,
    createdAt: 1,
    updatedAt: 1,
  }),
  uri: 'file:///generated.png',
};
const painting: Painting = {
  annotations: null,
  boardId: 'board-1',
  brief: null,
  canvasW: null,
  canvasX: null,
  canvasY: null,
  createdAt: '2026-10-15T00:00:00.000Z',
  files: { input: ['input-1'], output: [file.entry.id] },
  groupId: null,
  id: 'painting-1',
  kind: 'image',
  mode: 'generate',
  modelId: 'provider::image',
  orderKey: 'a0',
  params: {},
  prompt: 'A miniature city',
  providerId: 'provider',
  status: 'succeeded',
  updatedAt: '2026-10-15T00:00:00.000Z',
};
const unrelatedPainting: Painting = {
  ...painting,
  id: 'painting-2',
  files: { input: [], output: ['output-2'] },
};
const paintings = [painting, unrelatedPainting];
const dataApi = {
  delete: jest.fn(),
  get: jest.fn(),
  patch: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
} satisfies ApiClient;

it.each([1, 500])(
  'invalidates a burst of %i changed files in one cache pass without touching Sessions',
  async (count) => {
    jest.useFakeTimers();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    let changed!: (paths: readonly string[]) => void;
    const unsubscribe = jest.fn();
    const api: ApiClient = {
      ...dataApi,
      subscribeChanges: (listener) => {
        changed = listener;
        return unsubscribe;
      },
    };
    client.setQueryData(['/files/library'], []);
    client.setQueryData(['/files/library', { folderId: 'folder' }], []);
    client.setQueryData(['/files/folders', { parentId: 'folder' }], []);
    client.setQueryData(['/files/history', { id: 'lineage' }], []);
    client.setQueryData(['/agent-sessions'], []);
    client.setQueryData(['/agent-sessions/session'], {});
    client.setQueryData(['files', 'file-0', 123], {});
    client.setQueryData(['files', 'unrelated', 456], {});
    const matchingPage = fileQueryKeys.previewUriPage([{ id: 'file-0', updatedAt: 123 }]);
    const unrelatedPage = fileQueryKeys.previewUriPage([
      { ...file.entry, id: 'unrelated', updatedAt: 456 },
      { id: 'file-01', updatedAt: 789 },
    ]);
    const multiFilePage = fileQueryKeys.previewUriPage([
      { id: 'unrelated', updatedAt: 456 },
      { id: 'one:more', updatedAt: 789 },
    ]);
    const pageWithoutFileIds = fileQueryKeys.previewUriPage([{ id: 'file-0', updatedAt: 124 }]);
    expect(matchingPage).toEqual(['files', 'preview-uri-page', 'file-0:123']);
    expect(multiFilePage).toEqual(['files', 'preview-uri-page', 'unrelated:456,one:more:789']);
    client.setQueryDefaults(matchingPage, { meta: { fileEntryIds: ['file-0'] } });
    client.setQueryDefaults(multiFilePage, { meta: { fileEntryIds: ['unrelated', 'one:more'] } });
    client.setQueryDefaults(unrelatedPage, {
      meta: { fileEntryIds: ['unrelated', 'file-01'] },
    });
    client.setQueryData(matchingPage, []);
    client.setQueryData(multiFilePage, []);
    client.setQueryData(unrelatedPage, []);
    client.setQueryData(pageWithoutFileIds, []);
    client.setQueryDefaults(['painting-files'], { meta: { fileEntryIds: ['file-0'] } });
    client.setQueryData(['painting-files'], {});
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    let renderer: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        renderer = create(
          <QueryClientProvider client={client}>
            <DataApiProvider dataApi={api}>{null}</DataApiProvider>
          </QueryClientProvider>,
        );
      });
      for (let index = 0; index < count; index += 1)
        changed([
          '/files/library',
          '/files/folders',
          '/files/history',
          `/files/entries/file-${index}`,
        ]);
      changed(['/files/entries/one:more']);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(300);
      });
      expect(invalidate).toHaveBeenCalledTimes(1);
      expect(client.getQueryState(['/files/library'])?.isInvalidated).toBe(true);
      expect(client.getQueryState(['/files/library', { folderId: 'folder' }])?.isInvalidated).toBe(
        true,
      );
      expect(client.getQueryState(['/files/folders', { parentId: 'folder' }])?.isInvalidated).toBe(
        true,
      );
      expect(client.getQueryState(['/files/history', { id: 'lineage' }])?.isInvalidated).toBe(true);
      expect(client.getQueryState(['files', 'file-0', 123])?.isInvalidated).toBe(true);
      expect(client.getQueryState(matchingPage)?.isInvalidated).toBe(true);
      expect(client.getQueryState(multiFilePage)?.isInvalidated).toBe(true);
      expect(client.getQueryState(unrelatedPage)?.isInvalidated).toBe(false);
      expect(client.getQueryState(pageWithoutFileIds)?.isInvalidated).toBe(false);
      expect(client.getQueryState(['painting-files'])?.isInvalidated).toBe(true);
      expect(client.getQueryState(['files', 'unrelated', 456])?.isInvalidated).toBe(false);
      expect(client.getQueryState(['/agent-sessions'])?.isInvalidated).toBe(false);
      expect(client.getQueryState(['/agent-sessions/session'])?.isInvalidated).toBe(false);
    } finally {
      await act(async () => renderer?.unmount());
      client.clear();
      jest.useRealTimers();
    }
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  },
);

it.each([false, true])(
  'refreshes trash and restore projections with an active board query: %s',
  async (observeBoard) => {
    jest.useFakeTimers();
    let trashed = false;
    let changed!: (paths: readonly string[]) => void;
    let boardFiles: string[] | undefined;
    let galleryFiles: string[] = [];
    const unsubscribe = jest.fn();
    const resolveFiles = jest.fn(async (current: Painting) => ({
      inputs: [],
      outputs: current.id === painting.id && !trashed ? [file] : [],
    }));
    const api: ApiClient = {
      ...dataApi,
      subscribeChanges: (listener) => {
        changed = listener;
        return unsubscribe;
      },
    };
    const backend = {
      paintings: { resolveFiles },
    } as unknown as Backend;
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    jest.mocked(ExpoImage.loadAsync).mockResolvedValue({ height: 1024, width: 1024 } as never);

    function Probe() {
      const board = useQuery({
        ...resolvedPaintingFilesQueryOptions(backend.paintings, painting),
        enabled: observeBoard,
      });
      const gallery = usePaintingOutputs(paintings);
      useLayoutEffect(() => {
        boardFiles = board.data?.outputs.map(({ entry }) => entry.id);
        galleryFiles = [...gallery.byPaintingId.values()].flat().map(({ entry }) => entry.id);
      });
      return null;
    }

    let renderer: ReactTestRenderer | undefined;
    try {
      await act(async () => {
        renderer = create(
          <QueryClientProvider client={client}>
            <BackendProvider backend={backend}>
              <DataApiProvider dataApi={api}>
                <Probe />
              </DataApiProvider>
            </BackendProvider>
          </QueryClientProvider>,
        );
      });
      await waitForCondition(() => galleryFiles.length === 1);
      expect(galleryFiles).toEqual([file.entry.id]);
      expect(boardFiles).toEqual([file.entry.id]);

      trashed = true;
      await act(async () => changed([`/files/entries/${file.entry.id}`]));
      await waitForCondition(() => galleryFiles.length === 0 && boardFiles?.length === 0);

      trashed = false;
      await act(async () => changed([`/files/entries/${file.entry.id}`]));
      await waitForCondition(() => galleryFiles.length === 1 && boardFiles?.length === 1);
      expect(galleryFiles).toEqual([file.entry.id]);
      expect(boardFiles).toEqual([file.entry.id]);

      // Inputs participate even when the resolver currently returns no file for them.
      const beforeInputChange = resolveFiles.mock.calls.length;
      await act(async () => changed(['/files/entries/input-1']));
      await waitForCondition(() => resolveFiles.mock.calls.length > beforeInputChange);
      expect(
        resolveFiles.mock.calls.filter(([current]) => current.id === unrelatedPainting.id),
      ).toHaveLength(1);
    } finally {
      await act(async () => renderer?.unmount());
      client.clear();
      jest.useRealTimers();
    }
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  },
);

it.each([
  '/agent-sessions/session/messages',
  '/mcp-servers',
  '/mcp-servers/server-1',
  '/mcp-servers/server-1/tools',
])('coalesces %s invalidations with immediate caller refreshes', async (path) => {
  jest.useFakeTimers();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
  let changed!: (paths: readonly string[]) => void;
  const api: ApiClient = {
    ...dataApi,
    subscribeChanges: (listener) => {
      changed = listener;
      return () => {};
    },
  };
  const active = [path, { limit: 12 }];
  const completed = [path, { limit: 50 }];
  const inactive = [path, { limit: 30 }];
  const otherPath = '/agent-sessions/other/messages';
  for (const key of [active, completed, inactive, [otherPath]]) client.setQueryData(key, []);
  let resolveActive!: (data: string[]) => void;
  const activeRead = jest.fn(
    ({ signal }: { signal: AbortSignal }) =>
      new Promise<string[]>((resolve) => {
        resolveActive = resolve;
        expect(signal.aborted).toBe(false);
      }),
  );
  const observer = new QueryObserver(client, { queryKey: active, queryFn: activeRead });
  const release = observer.subscribe(() => {});
  const completedRead = jest.fn(async () => ['persisted']);
  const releaseCompleted = new QueryObserver(client, {
    queryKey: completed,
    queryFn: completedRead,
  }).subscribe(() => {});
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <DataApiProvider dataApi={api} />
        </QueryClientProvider>,
      );
    });
    changed([path, otherPath]);
    // The initiating caller already refreshed both active queries.
    const refresh = client.invalidateQueries({ queryKey: [path], type: 'active' });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    expect(activeRead).toHaveBeenCalledTimes(1);
    expect(completedRead).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(completed)?.isInvalidated).toBe(false);
    expect(client.getQueryState(inactive)?.isInvalidated).toBe(true);
    expect(client.getQueryState([otherPath])?.isInvalidated).toBe(true);

    resolveActive(['persisted']);
    await refresh;
    expect(client.getQueryData(active)).toEqual(['persisted']);

    // Another committed change without a live observer callback still refreshes active queries.
    changed([path]);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    expect(activeRead).toHaveBeenCalledTimes(2);
    expect(completedRead).toHaveBeenCalledTimes(2);
    resolveActive(['new persisted']);
  } finally {
    releaseCompleted();
    release();
    await act(async () => renderer?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});

it('does not let pagination fetches within the coalescing window suppress committed transcript invalidations', async () => {
  jest.useFakeTimers();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
  let changed!: (paths: readonly string[]) => void;
  const api: ApiClient = {
    ...dataApi,
    subscribeChanges: (listener) => {
      changed = listener;
      return () => {};
    },
  };
  const path = '/agent-sessions/session/messages';
  const key = [path, { limit: 12 }];
  client.setQueryData(key, {
    pageParams: [undefined],
    pages: [{ items: ['head-v1'], nextCursor: 'cursor-1' }],
  });
  const queryFn = jest.fn(async ({ pageParam }: { pageParam?: string }) =>
    pageParam === 'cursor-1'
      ? { items: ['older-page'], nextCursor: undefined }
      : { items: ['head-v2-translated'], nextCursor: 'cursor-1' },
  );
  const observer = new InfiniteQueryObserver(client, {
    getNextPageParam: (lastPage: { nextCursor?: string }) => lastPage.nextCursor,
    initialPageParam: undefined as string | undefined,
    queryFn,
    queryKey: key,
  });
  const release = observer.subscribe(() => {});
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <DataApiProvider dataApi={api} />
        </QueryClientProvider>,
      );
    });

    changed([path]);
    await act(async () => {
      await observer.fetchNextPage();
    });
    expect(queryFn).toHaveBeenCalledTimes(1);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
    expect(queryFn).toHaveBeenCalledTimes(3);
    expect(client.getQueryData<{ pages: { items: string[] }[] }>(key)?.pages[0].items).toEqual([
      'head-v2-translated',
    ]);
  } finally {
    release();
    await act(async () => renderer?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});

it('still invalidates transcript queries whose full refetch started before the write notification', async () => {
  jest.useFakeTimers();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
  let changed!: (paths: readonly string[]) => void;
  const api: ApiClient = {
    ...dataApi,
    subscribeChanges: (listener) => {
      changed = listener;
      return () => {};
    },
  };
  const path = '/agent-sessions/session/messages';
  const key = [path, { limit: 12 }];
  client.setQueryData(key, ['v1']);
  let resolveFirstFetch!: (data: string[]) => void;
  let fetchCount = 0;
  const queryFn = jest.fn(
    () =>
      new Promise<string[]>((resolve) => {
        fetchCount += 1;
        if (fetchCount === 1) {
          resolveFirstFetch = resolve;
          return;
        }
        resolve(['v2-after-write']);
      }),
  );
  const observer = new QueryObserver(client, { queryKey: key, queryFn });
  const release = observer.subscribe(() => {});
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <DataApiProvider dataApi={api} />
        </QueryClientProvider>,
      );
    });

    const staleRefetch = observer.refetch();
    expect(client.getQueryState(key)?.fetchStatus).toBe('fetching');

    // Write happens while the earlier full refetch is still in flight.
    changed([path]);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });

    expect(queryFn).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(key)).toEqual(['v2-after-write']);
    await act(async () => {
      resolveFirstFetch(['v1-stale']);
      await staleRefetch;
    });
    expect(client.getQueryData(key)).toEqual(['v2-after-write']);
  } finally {
    release();
    await act(async () => renderer?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});

async function waitForCondition(predicate: () => boolean) {
  for (let index = 0; index < 20; index += 1) {
    if (predicate()) return;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(300);
    });
  }
  throw new Error('Timed out waiting for painting file projections');
}

it('evicts inactive Agent bindings and refreshes active drafts only for affected agents', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  });
  let changed!: (paths: readonly string[]) => void;
  const api: ApiClient = {
    ...dataApi,
    subscribeChanges: (listener) => {
      changed = listener;
      return () => {};
    },
  };
  const active = '/agents/a/tool-bindings';
  const inactive = '/agents/b/tool-bindings';
  const other = '/agents/c/tool-bindings';
  for (const key of [active, inactive, other]) client.setQueryData([key], true);
  const read = jest.fn(async () => false);
  const release = new QueryObserver(client, { queryKey: [active], queryFn: read }).subscribe(
    () => {},
  );
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={client}>
          <DataApiProvider dataApi={api} />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      changed([active, inactive]);
    });
    expect(client.getQueryData([inactive])).toBeUndefined();
    expect(client.getQueryData([active])).toBe(false);
    expect(read).toHaveBeenCalledTimes(1);
    expect(client.getQueryData([other])).toBe(true);
  } finally {
    release();
    await act(async () => {
      renderer?.unmount();
    });
    client.clear();
  }
});
