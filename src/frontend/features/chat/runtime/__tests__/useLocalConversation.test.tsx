import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { resolveMessageCitations } from '@/frontend/utils/messageCitations';
import type { AgentEvent, AgentMessageView, AgentProtocol } from '@/shared/contracts/agent';

import { AgentSessionChatClient, type AgentSessionChatState } from '../AgentSessionChatClient';
import type { AgentMessageHistoryWindow } from '../useAgentMessageHistoryWindow';
import { useLocalConversation } from '../useLocalConversation';

const mockApi = { get: jest.fn() };
jest.mock('@/frontend/data', () => ({
  useApiClient: () => mockApi,
}));

const mockReconcile = jest.fn();
const mockClient = {
  getState: (): AgentSessionChatState => mockState,
  reconcilePersistedMessages: mockReconcile,
  cancelTurn: jest.fn(),
  respondApproval: jest.fn(),
  respondQuestion: jest.fn(),
  retryMessage: jest.fn(),
  editMessage: jest.fn(),
  forkSession: jest.fn(),
  deleteTurn: jest.fn(),
};
let mockState: AgentSessionChatState;
let mockActiveClient: typeof mockClient | AgentSessionChatClient = mockClient;
let mockWindow: AgentMessageHistoryWindow;
jest.mock('../ChatProvider', () => ({
  useAgentChatClient: () => ({ client: mockActiveClient, onSessionChanged: jest.fn() }),
  useAgentSessionState: (sessionId?: string) => mockUseAgentSessionState(sessionId),
}));
jest.mock('../useAgentMessageHistoryWindow', () => ({
  useAgentMessageHistoryWindow: () => mockWindow,
}));

const mockUseAgentSessionState = function useMockAgentSessionState(sessionId?: string) {
  const client = mockActiveClient;
  const subscribe = useCallback(
    (listener: () => void) =>
      sessionId && client instanceof AgentSessionChatClient
        ? client.subscribe(sessionId, listener)
        : () => undefined,
    [client, sessionId],
  );
  const getState = () =>
    sessionId && client instanceof AgentSessionChatClient ? client.getState(sessionId) : mockState;
  return useSyncExternalStore(subscribe, getState);
};

const message = (id: string, status: AgentMessageView['status'] = 'success'): AgentMessageView => ({
  id,
  role: 'assistant',
  sessionId: 'session',
  turnId: `${id}-turn`,
  status,
  parts: [{ id: `${id}-text`, type: 'text', text: id, state: 'done' }],
  createdAt: '2026-09-24T00:00:00.000Z',
  updatedAt: '2026-09-24T00:00:00.000Z',
  stats: null,
  modelId: null,
  inferenceSnapshot: null,
});
let result: ReturnType<typeof useLocalConversation>;
function Probe({ sessionId }: { sessionId?: string }) {
  const value = useLocalConversation({ sessionId, title: 'Title' });
  useEffect(() => {
    result = value;
  }, [value]);
  return null;
}
let renderer: ReactTestRenderer;
beforeEach(() => {
  jest.clearAllMocks();
  mockApi.get.mockReset();
  mockActiveClient = mockClient;
  mockState = {
    sessionId: 'session',
    status: 'ready',
    activeTurn: {
      id: 'live-turn',
      sessionId: 'session',
      assistantMessageId: 'live',
      status: 'running',
      startedAt: '2026-09-24T00:00:00.000Z',
      endedAt: null,
      error: null,
    },
    queuedInputs: [],
    liveMessages: [message('live', 'streaming')],
    pendingApprovals: [],
    pendingQuestion: null,
    enteringUserMessageId: 'live',
  };
  mockWindow = {
    dataKey: 'session',
    messages: [message('older')],
    hasNewerMessages: false,
    hasOlderMessages: false,
    hasUnfetchedOlderMessages: false,
    hiddenUserTurnCount: 0,
    isLoadingInitial: false,
    isRefreshing: false,
    isLoadingOlder: false,
    isLoadingNewer: false,
    loadOlder: jest.fn(),
    loadNewer: jest.fn(),
    retry: jest.fn(),
  };
});
afterEach(() => {
  act(() => renderer?.unmount());
});

it.each([
  ['live edge', false],
  ['older window', true],
] as const)(
  'hides only the requested answer through deletion and refresh at the %s',
  async (_, hasNewerMessages) => {
    const target = message('target');
    const question = { ...message('question'), role: 'user' as const, turnId: target.turnId };
    const neighbor = message('neighbor');
    const other = message('other');
    const firstDelete = Promise.withResolvers<void>();
    const secondDelete = Promise.withResolvers<void>();
    const deleteTurn = jest
      .fn()
      .mockReturnValueOnce(firstDelete.promise)
      .mockReturnValueOnce(secondDelete.promise);
    let emit!: (event: AgentEvent) => void;
    const protocol: Partial<AgentProtocol> = {
      deleteTurn,
      observeSession: async (sessionId, listener) => {
        emit = listener;
        return {
          unsubscribe() {},
          snapshot: {
            session: {
              id: sessionId,
              agentId: 'agent',
              name: 'Session',
              isNameManuallyEdited: false,
              createdAt: target.createdAt,
              updatedAt: target.updatedAt,
              forkBoundaryMessageId: null,
              forkedFromSessionId: null,
            },
            agent: { id: 'agent', name: 'Agent' },
            activeTurn: null,
            activeUserMessage: null,
            queuedInputs: [],
            streamingMessage: null,
            pendingApprovals: [],
            pendingQuestion: null,
            hasHistoryBeforeActiveTurn: null,
            capabilities: { approvals: true, attachments: false, reasoning: true, tools: true },
          },
        };
      },
    };
    const onTranscriptChanged = jest.fn();
    const client = new AgentSessionChatClient(protocol as AgentProtocol, { onTranscriptChanged });
    mockActiveClient = client;
    mockWindow = { ...mockWindow, hasNewerMessages, messages: [question, target, other, neighbor] };
    const keys = () => result.messages.map(({ key }) => key);
    const remove = (id: string) =>
      result.messages.find(({ key }) => key === id)!.actions.remove!.execute(undefined);

    await act(async () => {
      renderer = create(<Probe sessionId="session" />);
    });
    expect(keys()).toEqual(['question', 'target', 'other', 'neighbor']);
    let first!: ReturnType<typeof remove>;
    act(() => {
      first = remove(target.id);
    });
    expect(deleteTurn).toHaveBeenNthCalledWith(1, {
      sessionId: 'session',
      turnId: target.turnId,
      messageId: target.id,
    });
    expect(keys()).toEqual(['question', 'other', 'neighbor']);

    let second!: ReturnType<typeof remove>;
    act(() => {
      second = remove(other.id);
    });
    expect(keys()).toEqual(['question', 'neighbor']);

    act(() => {
      emit({ type: 'turn.deleted', turnId: target.turnId!, messageIds: [question.id, target.id] });
    });
    expect(onTranscriptChanged).toHaveBeenCalledWith('session');
    expect(keys()).toEqual(['question', 'neighbor']);

    // A failed history refresh still exposes the cached rows to the local projection.
    mockWindow = { ...mockWindow, error: new Error('History refresh failed') };
    act(() => renderer.update(<Probe sessionId="session" />));
    expect(keys()).toEqual(['question', 'neighbor']);

    await act(async () => {
      secondDelete.reject(new Error('Delete rejected'));
      await expect(second).resolves.toMatchObject({ state: 'rejected' });
    });
    expect(keys()).toEqual(['question', 'other', 'neighbor']);

    mockWindow = { ...mockWindow, error: undefined, messages: [other, neighbor] };
    act(() => renderer.update(<Probe sessionId="session" />));
    expect(keys()).toEqual(['other', 'neighbor']);
    expect(client.getState('session').pendingDeletedMessageIds).toBeUndefined();

    await act(async () => {
      firstDelete.resolve();
      await expect(first).resolves.toMatchObject({ state: 'applied' });
    });
    expect(client.getState('session').pendingDeletedMessageIds).toBeUndefined();
  },
);

it('merges live rows over history by id and hands persisted pages back to the client', () => {
  // Persistence may finish before the live observer delivers the terminal message.
  mockWindow.messages = [...mockWindow.messages, message('live')];
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });
  expect(result.messages.map((row) => [row.key, row.state])).toEqual([
    ['older', 'success'],
    ['live', 'streaming'],
  ]);
  expect(result.messageWindow.messages.map((row) => row.key)).toEqual(['older', 'live']);
  expect(result.snapshot).toMatchObject({
    title: 'Title',
    freshness: { state: 'current' },
    enteringMessageKey: 'live',
    liveMessages: [{ key: 'live' }],
  });
  expect(mockReconcile).toHaveBeenCalledWith('session', mockWindow.messages);
});

it('releases a partial citation when observation fails before the answer finalizes', () => {
  const text = 'An unfinished reference [cite:source-';
  const live = {
    ...message('live', 'streaming'),
    parts: [{ id: 'live-text', type: 'text', text, state: 'streaming' }],
  } satisfies AgentMessageView;
  mockState = { ...mockState, liveMessages: [live] };
  const displayedText = () => {
    const { display } = result.messages.find(({ key }) => key === live.id)!;
    const parts = display.data.parts!;
    return (
      resolveMessageCitations(
        parts,
        [],
        'display',
        undefined,
        display.status === 'pending',
      ).textByPartIndex.get(0)?.markdown ?? (parts[0].type === 'text' ? parts[0].text : undefined)
    );
  };
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });
  expect(displayedText()).toBe('An unfinished reference ');

  mockState = { ...mockState, status: 'error', error: new Error('Observation failed') };
  act(() => renderer.update(<Probe sessionId="session" />));

  expect(displayedText()).toBe(text);
  expect(mockState.liveMessages[0]).toBe(live);
  expect(live.status).toBe('streaming');
  expect(live.parts[0].text).toBe(text);
});

it('reconciles when a live answer finalizes or history arrives, independent of streaming text', () => {
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });
  expect(mockReconcile).toHaveBeenCalledTimes(1);

  for (const text of ['token', 'token flush']) {
    mockState = {
      ...mockState,
      liveMessages: [
        {
          ...message('live', 'streaming'),
          parts: [{ id: 'live-text', type: 'text', text, state: 'streaming' }],
        },
      ],
    };
    act(() => renderer.update(<Probe sessionId="session" />));
    expect(mockReconcile).toHaveBeenCalledTimes(1);
  }

  mockState = { ...mockState, liveMessages: [message('live')] };
  act(() => renderer.update(<Probe sessionId="session" />));
  expect(mockReconcile).toHaveBeenCalledTimes(2);
  expect(mockReconcile).toHaveBeenLastCalledWith('session', mockWindow.messages);

  mockWindow = { ...mockWindow, messages: [...mockWindow.messages, message('live')] };
  act(() => renderer.update(<Probe sessionId="session" />));
  expect(mockReconcile).toHaveBeenCalledTimes(3);
  expect(mockReconcile).toHaveBeenLastCalledWith('session', mockWindow.messages);
});

it.each(['session', 'client'])('resets remembered sibling answers when the %s changes', (owner) => {
  const live = { ...message('live', 'streaming'), parentId: 'question' };
  mockWindow = { ...mockWindow, messages: [{ ...message('old'), parentId: 'question' }] };
  mockState = { ...mockState, liveMessages: [live] };
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });
  expect(result.messages.at(-1)?.display.branch?.siblings.map(({ id }) => id)).toEqual([
    'old',
    'live',
  ]);

  mockWindow = { ...mockWindow, messages: [] };
  act(() => renderer.update(<Probe sessionId="session" />));
  expect(result.messages.at(-1)?.display.branch?.siblings.map(({ id }) => id)).toEqual([
    'old',
    'live',
  ]);

  if (owner === 'client') mockActiveClient = { ...mockClient };
  act(() => renderer.update(<Probe sessionId={owner === 'session' ? 'other' : 'session'} />));
  expect(result.messages.at(-1)?.display.branch).toBeUndefined();
});

it('excludes live rows from an older search window and projects nothing without a Session', () => {
  mockWindow = { ...mockWindow, hasNewerMessages: true };
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });
  expect(result.messages.map((row) => row.key)).toEqual(['older']);
  expect(result.liveResourceMessages).toEqual([]);
  const emptyResources = result.liveResourceMessages;
  act(() => renderer.update(<Probe />));
  expect(result.messages).toEqual([]);
  expect(result.snapshot.liveMessages).toEqual([]);
  expect(result.liveResourceMessages).toBe(emptyResources);
  expect(mockReconcile).toHaveBeenCalledTimes(1);
});

it('keeps liveResourceMessages referentially empty for text streaming and projects file or remote dispatch turns', () => {
  mockWindow = { ...mockWindow, hasNewerMessages: true };
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });
  const emptyResources = result.liveResourceMessages;
  expect(emptyResources).toEqual([]);

  // Additional text-only streaming deltas preserve the shared empty reference.
  mockState = {
    ...mockState,
    liveMessages: [
      {
        ...message('live', 'streaming'),
        parts: [{ id: 'live-text', type: 'text', text: 'more tokens', state: 'streaming' }],
      },
    ],
  };
  act(() => renderer.update(<Probe sessionId="session" />));
  expect(result.liveResourceMessages).toBe(emptyResources);

  // Live file or desktop_dispatch_task parts are exposed even when viewing older history.
  mockState = {
    ...mockState,
    liveMessages: [
      {
        ...message('live', 'streaming'),
        parts: [
          {
            id: 'live-file',
            type: 'file',
            fileEntryId: 'artifact-1',
            mediaType: 'image/png',
            filename: 'chart.png',
            purpose: 'artifact',
          },
        ],
      },
    ],
  };
  act(() => renderer.update(<Probe sessionId="session" />));
  expect(result.liveResourceMessages.map((row) => row.id)).toEqual(['live']);

  mockState = {
    ...mockState,
    liveMessages: [
      {
        ...message('live-dispatch', 'streaming'),
        parts: [
          {
            id: 'live-dispatch-part',
            type: 'dynamic-tool',
            toolCallId: 'dispatch-call',
            toolRef: { source: 'builtin', capabilityId: 'desktop_dispatch_task' },
            toolName: 'desktop_dispatch_task',
            title: 'Dispatch task to desktop',
            state: 'input-available',
          },
        ],
      },
    ],
  };
  act(() => renderer.update(<Probe sessionId="session" />));
  expect(result.liveResourceMessages.map((row) => row.id)).toEqual(['live-dispatch']);
});

const citationMessage = (id: string, sourceId = 'lookup-1'): AgentMessageView => ({
  ...message(id),
  parts: [
    {
      id: `${id}-tool`,
      type: 'dynamic-tool',
      toolName: 'web_search',
      title: 'web_search',
      toolCallId: `${id}-call`,
      toolRef: { source: 'builtin', capabilityId: 'web_search' },
      input: { query: 'source' },
      state: 'output-available',
      output: {
        value: [{ id: sourceId, title: id, url: 'https://example.com', content: 'Source' }],
        artifacts: [],
      },
    },
  ],
});

it('returns citation metadata before a streaming anchor without retaining tool bodies or changing the window', async () => {
  mockApi.get.mockResolvedValueOnce({
    items: [citationMessage('later'), mockState.liveMessages[0]!, citationMessage('earlier')],
  });
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });
  const windowMessages = result.messageWindow.messages;
  expect(
    await result.messageWindow.readCitations!('live', ['lookup-1'], new AbortController().signal),
  ).toEqual([{ id: 'lookup-1', title: 'earlier', url: 'https://example.com' }]);
  expect(mockApi.get).toHaveBeenCalledWith(
    '/agent-sessions/session/messages',
    expect.objectContaining({
      query: { aroundMessageId: 'live', aroundMode: 'exact', limit: 50 },
    }),
  );
  expect(result.messageWindow.messages).toBe(windowMessages);
});

it('keeps readCitations identity stable while live streaming updates arrive', () => {
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });
  const firstReadCitations = result.messageWindow.readCitations;
  mockState = {
    ...mockState,
    liveMessages: [
      {
        ...message('live', 'streaming'),
        parts: [{ id: 'live-text', type: 'text', text: 'live delta', state: 'streaming' }],
      },
    ],
  };
  act(() => {
    renderer.update(<Probe sessionId="session" />);
  });
  expect(result.messageWindow.readCitations).toBe(firstReadCitations);
});

it('finds sources past the former page cap and stops once the requested source is found', async () => {
  mockApi.get.mockImplementation(async (_url: string, options: { query?: { cursor?: string } }) => {
    const pageIndex = options.query?.cursor ? Number(options.query.cursor.split('-')[1]) : 1;
    return {
      items: [pageIndex === 27 ? citationMessage('older-source') : message(`msg-${pageIndex}`)],
      nextCursor: pageIndex < 30 ? `cursor-${pageIndex + 1}` : undefined,
    };
  });
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });

  expect(
    await result.messageWindow.readCitations!('msg-1', ['lookup-1'], new AbortController().signal),
  ).toEqual([{ id: 'lookup-1', title: 'older-source', url: 'https://example.com' }]);
  expect(mockApi.get).toHaveBeenCalledTimes(27);
});

it('finds scoped native URLs on an older page and prefers a tool source with the same ID', async () => {
  const nativeId = 'a1b2c3d4-1';
  const toolId = 'a1b2c3d4-2';
  const toolMessage = citationMessage('earlier', toolId);
  const earlier: AgentMessageView = {
    ...toolMessage,
    parts: [
      ...toolMessage.parts,
      ...[nativeId, toolId, 'native-1'].map((sourceId) => ({
        id: `part-${sourceId}`,
        type: 'source-url' as const,
        sourceId,
        title: 'Native source',
        url: 'https://example.com/native',
      })),
    ],
  };
  mockApi.get
    .mockResolvedValueOnce({ items: [message('target')], nextCursor: 'older' })
    .mockResolvedValueOnce({ items: [earlier] });
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });

  await expect(
    result.messageWindow.readCitations!(
      'target',
      [nativeId, toolId, 'native-1'],
      new AbortController().signal,
    ),
  ).resolves.toEqual([
    { id: nativeId, title: 'Native source', url: 'https://example.com/native' },
    { id: toolId, title: 'earlier', url: 'https://example.com' },
  ]);
  expect(mockApi.get).toHaveBeenCalledTimes(2);
});

it('shares cached pages and in-flight fetches across concurrent reads while isolating aborts', async () => {
  let resolveSecondPage!: (value: { items: AgentMessageView[]; nextCursor?: string }) => void;
  mockApi.get
    .mockResolvedValueOnce({
      items: [message('target')],
      nextCursor: 'cursor-2',
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecondPage = resolve;
        }),
    );
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });

  const controller1 = new AbortController();
  const controller2 = new AbortController();
  const firstRead = result.messageWindow.readCitations!('target', ['lookup-1'], controller1.signal);
  const secondRead = result.messageWindow.readCitations!(
    'target',
    ['lookup-1'],
    controller2.signal,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(mockApi.get).toHaveBeenCalledTimes(2);

  controller1.abort();
  await expect(firstRead).rejects.toMatchObject({ name: 'AbortError' });

  resolveSecondPage({
    items: [
      {
        ...message('earlier'),
        parts: [
          {
            id: 'earlier-tool',
            type: 'dynamic-tool',
            toolName: 'web_search',
            title: 'web_search',
            toolCallId: 'earlier-call',
            toolRef: { source: 'builtin', capabilityId: 'web_search' },
            input: { query: 'source' },
            state: 'output-available',
            output: {
              value: [{ id: 'lookup-1', title: 'Cached Source', url: 'https://example.com' }],
              artifacts: [],
            },
          },
        ],
      },
    ],
  });

  await expect(secondRead).resolves.toEqual([
    { id: 'lookup-1', title: 'Cached Source', url: 'https://example.com' },
  ]);
  expect(mockApi.get).toHaveBeenCalledTimes(2);

  await expect(
    result.messageWindow.readCitations!('target', ['lookup-1'], new AbortController().signal),
  ).resolves.toEqual([{ id: 'lookup-1', title: 'Cached Source', url: 'https://example.com' }]);
  expect(mockApi.get).toHaveBeenCalledTimes(2);
});

it('clears aborted sole-waiter in-flight fetch synchronously for immediate retry', async () => {
  let rejectAbortedFetch!: (reason?: unknown) => void;
  const sourcePage = {
    items: [
      {
        ...message('earlier'),
        parts: [
          {
            id: 'earlier-tool',
            type: 'dynamic-tool' as const,
            toolName: 'web_search',
            title: 'web_search',
            toolCallId: 'earlier-call',
            toolRef: { source: 'builtin' as const, capabilityId: 'web_search' },
            input: { query: 'source' },
            state: 'output-available' as const,
            output: {
              value: [{ id: 'lookup-1', title: 'Retried Source', url: 'https://example.com/2' }],
              artifacts: [],
            },
          },
        ],
      },
    ],
  };
  mockApi.get
    .mockResolvedValueOnce({
      items: [message('target')],
      nextCursor: 'cursor-2',
    })
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectAbortedFetch = reject;
        }),
    )
    .mockResolvedValueOnce(sourcePage);
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });

  const controller1 = new AbortController();
  const firstRead = result.messageWindow.readCitations!('target', ['lookup-1'], controller1.signal);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(mockApi.get).toHaveBeenCalledTimes(2);

  controller1.abort();
  const secondRead = result.messageWindow.readCitations!(
    'target',
    ['lookup-1'],
    new AbortController().signal,
  );
  await expect(firstRead).rejects.toMatchObject({ name: 'AbortError' });

  await expect(secondRead).resolves.toEqual([
    { id: 'lookup-1', title: 'Retried Source', url: 'https://example.com/2' },
  ]);
  expect(mockApi.get).toHaveBeenCalledTimes(3);
  rejectAbortedFetch(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  await new Promise((resolve) => setTimeout(resolve, 0));
});

it('invalidates cached citation pages when citation history changes, and keeps them warm on append', async () => {
  const sourceMessage = (title: string): AgentMessageView => ({
    ...message('earlier'),
    parts: [
      {
        id: 'earlier-tool',
        type: 'dynamic-tool',
        toolName: 'web_search',
        title: 'web_search',
        toolCallId: 'earlier-call',
        toolRef: { source: 'builtin', capabilityId: 'web_search' },
        input: { query: 'source' },
        state: 'output-available',
        output: {
          value: [{ id: 'lookup-1', title, url: 'https://example.com' }],
          artifacts: [],
        },
      },
    ],
  });
  mockApi.get
    .mockResolvedValueOnce({ items: [message('target')], nextCursor: 'cursor-2' })
    .mockResolvedValueOnce({ items: [sourceMessage('Initial Source')] })
    .mockResolvedValueOnce({ items: [message('target')], nextCursor: 'cursor-2' })
    .mockResolvedValueOnce({ items: [sourceMessage('Updated Source')] });
  mockState = { ...mockState, transcriptRevision: 1, citationHistoryRevision: 1 };
  act(() => {
    renderer = create(<Probe sessionId="session" />);
  });
  const firstReadCitations = result.messageWindow.readCitations;
  expect(result.messageWindow.revision).toBe('1');

  await expect(
    result.messageWindow.readCitations!('target', ['lookup-1'], new AbortController().signal),
  ).resolves.toEqual([{ id: 'lookup-1', title: 'Initial Source', url: 'https://example.com' }]);
  expect(mockApi.get).toHaveBeenCalledTimes(2);

  mockState = {
    ...mockState,
    transcriptRevision: 1,
    citationHistoryRevision: 1,
    liveMessages: [
      {
        ...message('live', 'streaming'),
        parts: [{ id: 'live-text', type: 'text', text: 'live delta', state: 'streaming' }],
      },
    ],
  };
  act(() => {
    renderer.update(<Probe sessionId="session" />);
  });
  expect(result.messageWindow.readCitations).toBe(firstReadCitations);
  await expect(
    result.messageWindow.readCitations!('target', ['lookup-1'], new AbortController().signal),
  ).resolves.toEqual([{ id: 'lookup-1', title: 'Initial Source', url: 'https://example.com' }]);
  expect(mockApi.get).toHaveBeenCalledTimes(2);

  mockState = { ...mockState, transcriptRevision: 2 };
  act(() => {
    renderer.update(<Probe sessionId="session" />);
  });
  expect(result.messageWindow.revision).toBe('1');
  expect(result.messageWindow.citationRetryRevision).toBe(2);
  await expect(
    result.messageWindow.readCitations!('target', ['lookup-1'], new AbortController().signal),
  ).resolves.toEqual([{ id: 'lookup-1', title: 'Initial Source', url: 'https://example.com' }]);
  expect(mockApi.get).toHaveBeenCalledTimes(2);

  mockState = { ...mockState, transcriptRevision: 3, citationHistoryRevision: 2 };
  act(() => {
    renderer.update(<Probe sessionId="session" />);
  });
  expect(result.messageWindow.revision).toBe('2');
  await expect(
    result.messageWindow.readCitations!('target', ['lookup-1'], new AbortController().signal),
  ).resolves.toEqual([{ id: 'lookup-1', title: 'Updated Source', url: 'https://example.com' }]);
  expect(mockApi.get).toHaveBeenCalledTimes(4);
});
