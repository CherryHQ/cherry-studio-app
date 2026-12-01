import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { DataApiProvider } from '@/frontend/data/DataApiProvider';
import type { ApiClient } from '@/shared/data/api/types';

import { useMessageUsageRecords } from '../useMessageUsageRecords';

const get = jest.fn();
const client = { get } as unknown as ApiClient;
const firstRecord = { id: 'first' };
const lastRecord = { id: 'last' };
let query: ReturnType<typeof useMessageUsageRecords>;
let queryClient: QueryClient;
let renderer: ReactTestRenderer | undefined;

function Probe() {
  const result = useMessageUsageRecords('message-1');
  useLayoutEffect(() => {
    query = result;
  }, [result]);
  return null;
}

async function mount() {
  await act(async () => {
    renderer = create(
      <QueryClientProvider client={queryClient}>
        <DataApiProvider dataApi={client}>
          <Probe />
        </DataApiProvider>
      </QueryClientProvider>,
    );
  });
}

function mockPages() {
  let finish!: (value: { items: { id: string }[] }) => void;
  get.mockResolvedValueOnce({ items: [firstRecord], nextCursor: 'next' }).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  return () => finish({ items: [lastRecord] });
}

beforeEach(() => {
  get.mockReset();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  queryClient.clear();
});

it('reads all pages in order before publishing the message usage records', async () => {
  const finish = mockPages();
  await mount();

  expect(query.records).toEqual([]);
  expect(get).toHaveBeenNthCalledWith(
    2,
    '/ai-usage-records',
    expect.objectContaining({
      query: expect.objectContaining({ messageId: 'message-1', cursor: 'next' }),
    }),
  );
  await act(async () => finish());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(query.records).toEqual([firstRecord, lastRecord]);
  expect(get).toHaveBeenCalledTimes(2);
});

it('cancels the paginated read when the detail sheet leaves', async () => {
  const finish = mockPages();
  await mount();
  const options = get.mock.calls[1][1] as { signal: AbortSignal };
  act(() => renderer?.unmount());
  renderer = undefined;
  expect(options.signal.aborted).toBe(true);
  await act(async () => finish());
});
