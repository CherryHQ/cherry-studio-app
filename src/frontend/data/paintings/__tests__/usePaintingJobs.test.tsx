import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DataApiProvider } from '@/frontend/data/DataApiProvider';
import type { JobSnapshot } from '@/shared/data/api/schemas/jobs';
import type { ApiClient } from '@/shared/data/api/types';

import {
  readPaintingJobFailure,
  paintingJobInterruptionReason,
  usePaintingJobs,
} from '../usePaintingJobs';

function jobSnapshot(overrides: Partial<JobSnapshot>): JobSnapshot {
  return {
    attempt: 1,
    cancelRequested: false,
    cancelRequestedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    error: null,
    finishedAt: null,
    id: 'job-1',
    idempotencyKey: null,
    input: null,
    maxAttempts: 1,
    metadata: {},
    output: null,
    parentId: null,
    priority: 0,
    queue: 'painting',
    scheduledAt: '2026-01-01T00:00:00.000Z',
    startedAt: null,
    status: 'running',
    timeoutMs: null,
    type: 'painting.generate',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

let activeJobs: JobSnapshot[] = [];
let interruptedJobs: JobSnapshot[] = [];

const getJobs = jest.fn(async (path: string, options?: { query?: { status?: string } }) =>
  path === '/jobs' && !options?.query?.status?.includes('running') ? interruptedJobs : activeJobs,
);
const dataApi = {
  delete: jest.fn(),
  get: getJobs,
  patch: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
} as unknown as jest.Mocked<ApiClient>;

let api: ReturnType<typeof usePaintingJobs> | undefined;
let renderer: ReactTestRenderer | undefined;
let queryClient: QueryClient;

function Probe() {
  const jobs = usePaintingJobs();
  useEffect(() => {
    api = jobs;
  }, [jobs]);
  return null;
}

async function mountProbe() {
  await act(async () => {
    renderer = create(
      <QueryClientProvider client={queryClient}>
        <DataApiProvider dataApi={dataApi}>
          <Probe />
        </DataApiProvider>
      </QueryClientProvider>,
    );
  });
}

async function settle() {
  for (let index = 0; index < 10; index += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  api = undefined;
  activeJobs = [];
  interruptedJobs = [];
  queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  queryClient.clear();
});

describe('usePaintingJobs', () => {
  it('indexes jobs by the painting they write into', async () => {
    activeJobs = [jobSnapshot({ id: 'job-a', input: { paintingId: 'painting-1' } })];
    interruptedJobs = [
      jobSnapshot({ id: 'job-b', input: { paintingId: 'painting-2' }, status: 'failed' }),
    ];
    await mountProbe();
    await settle();

    expect(api?.activeByPaintingId.get('painting-1')?.id).toBe('job-a');
    expect(api?.interruptedByPaintingId.get('painting-2')?.id).toBe('job-b');
    expect(api?.activeByPaintingId.get('painting-2')).toBeUndefined();
  });

  it('keeps the newest job per painting and skips rows with no receipt', async () => {
    // The list arrives newest first, so the first hit per painting wins.
    activeJobs = [
      jobSnapshot({ id: 'job-new', input: { paintingId: 'painting-1' } }),
      jobSnapshot({ id: 'job-old', input: { paintingId: 'painting-1' } }),
      jobSnapshot({ id: 'job-orphan', input: null }),
    ];
    await mountProbe();
    await settle();

    expect(api?.activeByPaintingId.size).toBe(1);
    expect(api?.activeByPaintingId.get('painting-1')?.id).toBe('job-new');
  });

  it('refreshes the gallery when a generation enters the active set', async () => {
    await mountProbe();
    await settle();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    // Enqueueing writes the receipt straight into the database, but the board
    // list the gallery renders from is a cached page that nothing else refetches.
    activeJobs = [jobSnapshot({ id: 'job-a', input: { paintingId: 'painting-1' } })];
    await act(async () => {
      await queryClient.refetchQueries();
    });
    await settle();

    expect(refreshesBoardGallery(invalidate)).toBe(true);
  });

  it('refreshes the gallery when a generation leaves the active set', async () => {
    activeJobs = [jobSnapshot({ id: 'job-a', input: { paintingId: 'painting-1' } })];
    await mountProbe();
    await settle();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    activeJobs = [];
    await act(async () => {
      await queryClient.refetchQueries();
    });
    await settle();

    // Nothing else invalidates the board list while the user sits on the gallery.
    expect(refreshesBoardGallery(invalidate)).toBe(true);
  });

  it('shares one poll and one transition detector across concurrent observers', async () => {
    jest.useFakeTimers();
    const intervals = jest.spyOn(globalThis, 'setInterval');
    const clearPoll = jest.spyOn(globalThis, 'clearInterval');
    const activeRequests = () =>
      getJobs.mock.calls.filter(([, options]) => options?.query?.status?.includes('running'))
        .length;
    const render = async (first: boolean, second: boolean) => {
      await act(async () => {
        const tree = (
          <QueryClientProvider client={queryClient}>
            <DataApiProvider dataApi={dataApi}>
              {first ? <Probe key="first" /> : null}
              {second ? <Probe key="second" /> : null}
            </DataApiProvider>
          </QueryClientProvider>
        );
        if (renderer) renderer.update(tree);
        else renderer = create(tree);
      });
    };
    try {
      activeJobs = [jobSnapshot({ id: 'job-a', input: { paintingId: 'painting-1' } })];
      const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
      await render(true, false);
      await act(async () => jest.advanceTimersByTimeAsync(1));
      const initialResult = api;
      await render(true, true);
      expect(activeRequests()).toBe(1);
      expect(intervals.mock.calls.filter(([, delay]) => delay === 1000)).toHaveLength(1);
      expect(invalidate).toHaveBeenCalledTimes(1);

      // The coordinator survives the first observer and keeps polling unchanged data.
      await render(false, true);
      const secondResult = api;
      expect(secondResult).toEqual(initialResult);
      await act(async () => jest.advanceTimersByTimeAsync(1000));
      expect(activeRequests()).toBe(2);
      expect(api).toBe(secondResult);
      expect(invalidate).toHaveBeenCalledTimes(1);

      activeJobs = [];
      await act(async () => jest.advanceTimersByTimeAsync(1000));
      expect(activeRequests()).toBe(3);
      expect(invalidate).toHaveBeenCalledTimes(3);
      expect(invalidate).toHaveBeenLastCalledWith({
        exact: true,
        queryKey: ['/jobs', { limit: 100, status: 'failed,cancelled', type: 'painting.generate' }],
      });

      const queryKey = ['/jobs', { status: 'pending,running,delayed', type: 'painting.generate' }];
      await act(async () => queryClient.setQueryData(queryKey, [jobSnapshot({ id: 'job-b' })]));
      expect(invalidate).toHaveBeenCalledTimes(4);
      const poll = intervals.mock.results.at(-1)?.value;

      await render(false, false);
      expect(clearPoll).toHaveBeenCalledWith(poll);
      await act(async () => queryClient.setQueryData(queryKey, []));
      await act(async () => jest.advanceTimersByTimeAsync(2000));
      expect(activeRequests()).toBe(3);
      expect(invalidate).toHaveBeenCalledTimes(4);
    } finally {
      intervals.mockRestore();
      clearPoll.mockRestore();
      // Unmount while fake timers are still installed so cleanup clears the same clock.
      await act(async () => renderer?.unmount());
      renderer = undefined;
      jest.useRealTimers();
    }
  });

  it('does not refresh the gallery while the same generation keeps running', async () => {
    activeJobs = [jobSnapshot({ id: 'job-a', input: { paintingId: 'painting-1' } })];
    await mountProbe();
    await settle();
    const invalidate = jest.spyOn(queryClient, 'invalidateQueries');

    await act(async () => {
      await queryClient.refetchQueries();
    });
    await settle();

    expect(invalidate).not.toHaveBeenCalled();
  });
});

function refreshesBoardGallery(invalidate: jest.SpyInstance) {
  return invalidate.mock.calls.some(([filters]) =>
    filters?.predicate?.({ queryKey: ['/painting-boards', { limit: 20 }] }),
  );
}

describe('paintingJobInterruptionReason', () => {
  it('maps diagnostics to a closed user-facing reason', () => {
    expect(
      paintingJobInterruptionReason(
        jobSnapshot({
          error: { code: 'JOB_HANDLER_THREW', message: 'Invalid JSON response', retryable: true },
          status: 'failed',
        }),
      ),
    ).toBe('failed');
    expect(
      paintingJobInterruptionReason(
        jobSnapshot({
          error: {
            code: 'JOB_CANCELLED',
            message: 'Cancelled by startup recovery',
            retryable: false,
          },
          status: 'cancelled',
        }),
      ),
    ).toBe('interrupted');
    expect(paintingJobInterruptionReason(undefined)).toBe('interrupted');
  });
});

describe('readPaintingJobFailure', () => {
  it('prefers the structured failure snapshot reason over generic failure status', () => {
    expect(
      readPaintingJobFailure(
        jobSnapshot({
          status: 'failed',
          error: {
            code: 'JOB_HANDLER_THREW',
            message: 'HTTP 200 payload missing data',
            retryable: false,
            params: {
              failure: {
                version: 1,
                reasonCode: 'parse',
                source: { layer: 'provider', code: 'invalid_response' },
              },
            },
          },
        }),
      ),
    ).toMatchObject({ reasonCode: 'parse' });
  });
});
