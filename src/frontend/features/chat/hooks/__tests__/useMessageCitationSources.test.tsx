import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  ConversationCitationReader,
  ConversationMessage,
  ResourceValue,
} from '@/frontend/appShell/conversation';

import { useMessageCitationSources } from '../useMessageCitationSources';

jest.mock('@/frontend/appShell/conversation', () => ({
  readToolCitations: jest.requireActual('@/frontend/appShell/conversation/readToolCitations')
    .readToolCitations,
}));
const answer: ConversationMessage = {
  key: 'answer',
  state: 'success',
  completeness: 'complete',
  actions: {},
  display: {
    id: 'answer',
    role: 'assistant',
    status: 'success',
    data: { parts: [{ type: 'text', text: 'Answer [cite:lookup-1]' }] },
  },
};
let current: readonly ConversationMessage[];
function Probe({
  messages,
  scope = 'desktop/session',
  revision = '1',
  reader,
  citationRetryRevision,
}: {
  messages: readonly ConversationMessage[];
  scope?: string;
  revision?: string;
  reader?: ConversationCitationReader;
  citationRetryRevision?: number;
}) {
  const value = useMessageCitationSources(messages, scope, reader, revision, citationRetryRevision);
  useLayoutEffect(() => {
    current = value;
  }, [value]);
  return null;
}
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

it('does not inspect native source IDs or query history for prose without citation markers', async () => {
  const readSourceId = jest.fn(() => 'native-1');
  const reader = jest.fn();
  const message: ConversationMessage = {
    ...answer,
    display: {
      ...answer.display,
      data: {
        parts: [
          { type: 'text', text: 'Ordinary answer' },
          {
            type: 'source-url',
            url: 'https://example.com',
            get sourceId() {
              return readSourceId();
            },
          },
        ],
      },
    },
  };
  const client = new QueryClient();
  let row!: ReactTestRenderer;
  await act(async () => {
    row = create(
      <QueryClientProvider client={client}>
        <Probe messages={[message]} reader={reader} />
      </QueryClientProvider>,
    );
  });
  expect(current[0]).toBe(message);
  expect(readSourceId).not.toHaveBeenCalled();
  expect(reader).not.toHaveBeenCalled();
  await act(async () => row.unmount());
  client.clear();
});

it('admits prose before deferred tool sources finish and resolves without opening a detail', async () => {
  let resolve!: (value: ResourceValue) => void;
  const read = jest.fn(
    () =>
      new Promise<ResourceValue>((done) => {
        resolve = done;
      }),
  );
  const message = {
    ...answer,
    tools: [
      {
        key: 'call',
        title: 'mcp__cherry-tools__web_search',
        state: 'completed' as const,
        output: { kind: 'deferred' as const, key: 'output', read },
      },
    ],
  };
  const client = new QueryClient();
  let row!: ReactTestRenderer;
  await act(async () => {
    row = create(
      <QueryClientProvider client={client}>
        <Probe messages={[message]} />
      </QueryClientProvider>,
    );
  });
  expect(current[0]).toBe(message);
  expect(read).toHaveBeenCalledTimes(1);
  await act(async () => {
    resolve({
      kind: 'json',
      complete: true,
      value: [{ id: 'lookup-1', title: 'Source', url: 'https://example.com' }],
    });
    await settle();
  });
  expect(current[0].display.data.citationSources).toMatchObject([
    { id: 'lookup-1', title: 'Source' },
  ]);
  await act(async () => row.unmount());
  client.clear();
});

it('keeps resolved citation markers visible as more IDs arrive during streaming', async () => {
  const client = new QueryClient();
  const first = { id: 'lookup-1', title: 'First source' };
  const second = { id: 'lookup-2', title: 'Second source' };
  let resolve!: (sources: (typeof second)[]) => void;
  const reader = jest
    .fn<ReturnType<ConversationCitationReader>, Parameters<ConversationCitationReader>>()
    .mockResolvedValueOnce([first])
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
  const render = (text: string) => (
    <QueryClientProvider client={client}>
      <Probe
        messages={[
          {
            ...answer,
            state: 'pending',
            display: {
              ...answer.display,
              data: { parts: [{ type: 'text', text }] },
            },
          },
        ]}
        reader={reader}
      />
    </QueryClientProvider>
  );
  let row!: ReactTestRenderer;
  try {
    await act(async () => {
      row = create(render('First [cite:lookup-1]'));
    });
    await act(settle);
    expect(current[0].display.data.citationSources).toEqual([first]);

    await act(async () => row.update(render('First [cite:lookup-1] then [cite:lookup-2]')));
    expect(current[0].display.data.citationSources).toEqual([first]);
    expect(reader.mock.calls.map(([, ids]) => ids)).toEqual([['lookup-1'], ['lookup-2']]);

    await act(async () => {
      resolve([second]);
      await settle();
    });
    expect(current[0].display.data.citationSources).toEqual([first, second]);

    await act(async () => row.update(render('Only [cite:lookup-2]')));
    expect(current[0].display.data.citationSources).toEqual([second]);
  } finally {
    await act(async () => row?.unmount());
    client.clear();
  }
});

it('does not reuse earlier lookup facts across a history revision or desktop scope', async () => {
  const client = new QueryClient();
  let count = 0;
  const reader = jest.fn(async () => [
    { id: 'lookup-1', title: String(++count), url: 'https://example.com' },
  ]);
  let row!: ReactTestRenderer;
  const render = (scope: string, revision: string) => (
    <QueryClientProvider client={client}>
      <Probe messages={[answer]} scope={scope} revision={revision} reader={reader} />
    </QueryClientProvider>
  );
  await act(async () => {
    row = create(render('desktop-a/session', '1'));
  });
  await act(settle);
  expect(current[0].display.data.citationSources?.[0].title).toBe('1');
  await act(async () => {
    row.update(render('desktop-a/session', '2'));
  });
  await act(settle);
  expect(current[0].display.data.citationSources?.[0].title).toBe('2');
  await act(async () => {
    row.update(render('desktop-b/session', '2'));
  });
  await act(settle);
  expect(current[0].display.data.citationSources?.[0].title).toBe('3');
  expect(reader).toHaveBeenCalledTimes(3);
  await act(async () => row.unmount());
  client.clear();
});

it('keeps settled rows referentially stable and avoids re-scanning unchanged parts during streaming', async () => {
  const readSettledText = jest.fn(() => 'Settled [cite:lookup-1]');
  const settled: ConversationMessage = {
    key: 'settled',
    state: 'success',
    completeness: 'complete',
    actions: {},
    display: {
      id: 'settled',
      role: 'assistant',
      status: 'success',
      data: {
        parts: [
          {
            type: 'text',
            get text() {
              return readSettledText();
            },
          },
        ],
      },
    },
    tools: [
      {
        key: 'call-1',
        title: 'mcp__cherry-tools__web_search',
        state: 'completed',
        output: {
          kind: 'inline',
          value: {
            kind: 'json',
            complete: true,
            value: [{ id: 'lookup-1', title: 'Source', url: 'https://example.com' }],
          },
        },
      },
    ],
  };
  const streaming1: ConversationMessage = {
    key: 'streaming',
    state: 'pending',
    completeness: 'complete',
    actions: {},
    display: {
      id: 'streaming',
      role: 'assistant',
      status: 'pending',
      data: { parts: [{ type: 'text', text: 'First token' }] },
    },
  };
  const streaming2: ConversationMessage = {
    ...streaming1,
    display: {
      ...streaming1.display,
      data: { parts: [{ type: 'text', text: 'First token second token' }] },
    },
  };
  const client = new QueryClient();
  let row!: ReactTestRenderer;
  await act(async () => {
    row = create(
      <QueryClientProvider client={client}>
        <Probe messages={[settled, streaming1]} />
      </QueryClientProvider>,
    );
  });
  await act(settle);
  const firstSettledRow = current[0];
  expect(firstSettledRow.display.data.citationSources).toHaveLength(1);
  expect(readSettledText).toHaveBeenCalledTimes(1);
  readSettledText.mockClear();

  await act(async () => {
    row.update(
      <QueryClientProvider client={client}>
        <Probe messages={[settled, streaming2]} />
      </QueryClientProvider>,
    );
  });
  await act(settle);
  expect(current[0]).toBe(firstSettledRow);
  expect(current[1]).toBe(streaming2);
  expect(readSettledText).not.toHaveBeenCalled();

  await act(async () => row.unmount());
  client.clear();
});

it('retries only unresolved and newly persisted anchors when history appends', async () => {
  const byKey = (key: string, state: ConversationMessage['state']): ConversationMessage => ({
    ...answer,
    key,
    state,
    display: { ...answer.display, id: key, status: state === 'streaming' ? 'pending' : 'success' },
  });
  const settled = byKey('settled', 'success');
  const unresolved = byKey('unresolved', 'success');
  const live = byKey('live', 'streaming');
  const originalSource = { id: 'lookup-1', title: 'Original' };
  const persistedSource = { id: 'lookup-1', title: 'After persistence' };
  let isPersisted = false;
  const reader = jest.fn(async (id: string) => {
    if (id === 'settled') return [originalSource];
    if (id === 'live') return [isPersisted ? persistedSource : originalSource];
    return isPersisted ? [persistedSource] : [];
  });
  const client = new QueryClient();
  const draw = (append: number, messages: readonly ConversationMessage[]) => (
    <QueryClientProvider client={client}>
      <Probe messages={messages} reader={reader} citationRetryRevision={append} />
    </QueryClientProvider>
  );
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(draw(0, [settled, unresolved, live]));
  });
  await act(settle);
  const settledRow = current[0];
  expect(settledRow.display.data.citationSources).toEqual([originalSource]);
  expect(current[1]).toBe(unresolved);

  reader.mockClear();
  isPersisted = true;
  await act(async () => renderer.update(draw(1, [settled, unresolved, byKey('live', 'success')])));
  await act(settle);
  expect(reader.mock.calls.map(([id]) => id).sort()).toEqual(['live', 'unresolved']);
  expect(current[0]).toBe(settledRow);
  expect(current[1].display.data.citationSources).toEqual([persistedSource]);
  expect(current[2].display.data.citationSources).toEqual([persistedSource]);

  await act(async () => renderer.unmount());
  client.clear();
});
