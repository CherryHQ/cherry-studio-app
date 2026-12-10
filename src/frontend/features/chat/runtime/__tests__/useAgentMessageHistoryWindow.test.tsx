import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { queryKeys } from '@/frontend/data';
import type { AgentMessageView, AgentProtocol } from '@/shared/contracts/agent';
import type {
  AgentSessionMessagePage,
  ListAgentSessionMessagesQuery,
} from '@/shared/data/api/schemas/agentSessionMessages';

import { AgentSessionChatClient } from '../AgentSessionChatClient';
import {
  resetAgentMessageHistoryHead,
  useAgentMessageHistoryWindow,
} from '../useAgentMessageHistoryWindow';

const mockGet = jest.fn(
  async (
    _url: string,
    _options?: { query?: ListAgentSessionMessagesQuery },
  ): Promise<AgentSessionMessagePage> => ({ items: [] }),
);
jest.mock('@/frontend/data', () => ({
  ...jest.requireActual('@/frontend/data'),
  useApiClient: () => ({ get: mockGet }),
}));

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('useAgentMessageHistoryWindow', () => {
  let queryClient: QueryClient;
  let renderer: ReactTestRenderer;
  beforeEach(() => mockGet.mockClear());
  afterEach(() => {
    act(() => renderer.unmount());
    queryClient.clear();
  });

  test('retries branch preparation after failure instead of marking it prepared', async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const prepareAround = jest
      .fn()
      .mockRejectedValueOnce(new Error('branch failed'))
      .mockResolvedValue(undefined);
    let window!: ReturnType<typeof useAgentMessageHistoryWindow>;
    function Probe() {
      const currentWindow = useAgentMessageHistoryWindow(
        'retry-session',
        { messageId: 'source' },
        { prepareAround },
      );
      useLayoutEffect(() => {
        window = currentWindow;
      });
      return null;
    }
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await act(settle);
    expect(window.error).toBeDefined();
    await act(async () => {
      await window.retry();
    });
    expect(prepareAround).toHaveBeenCalledTimes(2);
  });

  test('never installs a prepared exact window whose only match is an ancestor', async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let window!: ReturnType<typeof useAgentMessageHistoryWindow>;
    const ancestor: AgentMessageView = {
      id: 'ancestor',
      sessionId: 'exact-session',
      turnId: null,
      role: 'user',
      status: 'success',
      parts: [],
      stats: null,
      modelId: null,
      inferenceSnapshot: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    function Probe() {
      const current = useAgentMessageHistoryWindow('exact-session', {
        messageId: 'source',
        aroundMode: 'exact',
        preparedPage: { items: [ancestor] },
      });
      useLayoutEffect(() => {
        window = current;
      });
      return null;
    }
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await act(settle);
    expect(window.messages).toEqual([]);
    expect(window.error).toBeDefined();
    expect(mockGet).toHaveBeenCalledWith(
      '/agent-sessions/exact-session/messages',
      expect.objectContaining({
        query: expect.objectContaining({ aroundMessageId: 'source', aroundMode: 'exact' }),
      }),
    );
  });

  test('prepares a message window once, though preparing refetches it', async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.agentSessions.messages('session') });
    // Selecting a branch changes the transcript, as AgentSessionChatClient.selectMessage does.
    const prepareAround = jest.fn(async () => {
      void invalidate();
    });
    function Probe() {
      useAgentMessageHistoryWindow(
        'session',
        { messageId: 'hit' },
        { settledOnly: true, prepareAround },
      );
      return null;
    }
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await act(settle);
    expect(prepareAround).toHaveBeenCalledTimes(1);

    // A later transcript change, such as choosing another answer, reads again without re-preparing.
    await act(async () => {
      void invalidate();
      await settle();
    });
    expect(prepareAround).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  test('counts hidden loaded user turns separately from unfetched older pages', async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const makeMessage = (index: number): AgentMessageView => ({
      id: `m-${index}`,
      sessionId: 'three-turn-session',
      turnId: `t-${Math.floor(index / 2)}`,
      role: index % 2 === 0 ? 'user' : 'assistant',
      status: 'success',
      parts: [],
      stats: null,
      modelId: null,
      inferenceSnapshot: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    // API returns newest-first pages; 6 messages = 3 turns with no older page cursor.
    mockGet.mockResolvedValueOnce({
      items: [5, 4, 3, 2, 1, 0].map(makeMessage),
    });

    let window!: ReturnType<typeof useAgentMessageHistoryWindow>;
    function Probe() {
      const current = useAgentMessageHistoryWindow('three-turn-session');
      useLayoutEffect(() => {
        window = current;
      });
      return null;
    }

    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await act(settle);

    expect(window.messages).toHaveLength(4);
    expect(window.hasOlderMessages).toBe(true);
    expect(window.hasUnfetchedOlderMessages).toBe(false);
    expect(window.hiddenUserTurnCount).toBe(1);

    await act(async () => {
      await window.loadOlder();
    });
    await act(settle);

    expect(window.messages).toHaveLength(6);
    expect(window.hasOlderMessages).toBe(false);
    expect(window.hasUnfetchedOlderMessages).toBe(false);
    expect(window.hiddenUserTurnCount).toBe(0);
  });

  function makeTestMessages(sessionId: string, count: number, prefix = 'm') {
    return Array.from(
      { length: count },
      (_, index): AgentMessageView => ({
        id: `${prefix}-${index}`,
        sessionId,
        turnId: `t-${Math.floor(index / 2)}`,
        role: index % 2 === 0 ? 'user' : 'assistant',
        status: 'success',
        parts: [],
        stats: null,
        modelId: null,
        inferenceSnapshot: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    );
  }

  test('preserves loaded head across live-edge single-page invalidation when new turns settle', async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const sessionId = 'live-single-page';
    const history = makeTestMessages(sessionId, 30);
    let settledCount = 28;

    mockGet.mockImplementation(async (_url, options) => {
      const limit = options?.query?.limit ?? 12;
      const newestFirst = history
        .slice(0, settledCount)
        .toReversed()
        .map((row) => ({ ...row, parts: [...row.parts] }));
      const pageItems = newestFirst.slice(0, limit);
      const hasMore = newestFirst.length > limit;
      return hasMore
        ? { items: pageItems, nextCursor: `cursor-after-${limit}` }
        : { items: pageItems };
    });

    let window!: ReturnType<typeof useAgentMessageHistoryWindow>;
    function Probe() {
      const current = useAgentMessageHistoryWindow(sessionId);
      useLayoutEffect(() => {
        window = current;
      });
      return null;
    }

    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await act(settle);

    // Initial window fetches 12 (indices 16..27), then reveals 4 -> 8 -> 12 without extra API calls.
    await act(async () => {
      await window.loadOlder();
    });
    await act(async () => {
      await window.loadOlder();
    });
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(window.messages.map((message) => message.id)).toEqual(
      history.slice(16, 28).map((message) => message.id),
    );
    expect(window.hasUnfetchedOlderMessages).toBe(true);

    const previousMessages = window.messages;
    // New turn (indices 28..29) settles on live edge; all 12 loaded head items (16..27) must remain.
    settledCount = 30;
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentSessions.messages(sessionId),
      });
      await settle();
    });

    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(mockGet).toHaveBeenLastCalledWith(
      `/agent-sessions/${sessionId}/messages`,
      expect.objectContaining({
        query: expect.objectContaining({ limit: 24 }),
      }),
    );
    expect(window.messages).toHaveLength(14);
    expect(window.messages[0]?.id).toBe('m-16');
    for (const [index, row] of previousMessages.entries()) {
      expect(window.messages[index]).toBe(row);
    }
    expect(window.messages.at(-1)?.id).toBe('m-29');
    expect(window.hasUnfetchedOlderMessages).toBe(true);
  });

  test('preserves loaded head across live-edge multi-page invalidation without skipping or duplicating items', async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const sessionId = 'live-multi-page';
    const history = makeTestMessages(sessionId, 30);
    let settledCount = 24;

    mockGet.mockImplementation(async (_url, options) => {
      const limit = options?.query?.limit ?? 12;
      const newestFirst = history.slice(0, settledCount).toReversed();
      if (!options?.query?.cursor) {
        const items = newestFirst.slice(0, limit);
        const tailIndex = settledCount - items.length;
        return tailIndex > 0 ? { items, nextCursor: `cursor-before-${tailIndex}` } : { items };
      }
      const beforeIndex = Number(options.query.cursor.replace('cursor-before-', ''));
      const olderNewestFirst = history.slice(0, beforeIndex).toReversed();
      const items = olderNewestFirst.slice(0, limit);
      const remaining = beforeIndex - items.length;
      return remaining > 0 ? { items, nextCursor: `cursor-before-${remaining}` } : { items };
    });

    let window!: ReturnType<typeof useAgentMessageHistoryWindow>;
    function Probe() {
      const current = useAgentMessageHistoryWindow(sessionId);
      useLayoutEffect(() => {
        window = current;
      });
      return null;
    }

    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await act(settle);

    // Reveal initial 12 (4 -> 8 -> 12), then fetch page 1 (older 12: indices 0..11).
    await act(async () => {
      await window.loadOlder();
    });
    await act(async () => {
      await window.loadOlder();
    });
    await act(async () => {
      await window.loadOlder();
    });
    await act(settle);
    expect(window.messages).toHaveLength(24);
    expect(window.messages[0]?.id).toBe('m-0');
    expect(window.messages.at(-1)?.id).toBe('m-23');

    // New turn settles (indices 24..25); page 0 keeps anchor m-12 and page 1 keeps m-0..m-11.
    settledCount = 26;
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentSessions.messages(sessionId),
      });
      await settle();
    });

    expect(window.messages.map((message) => message.id)).toEqual(
      history.slice(0, 26).map((message) => message.id),
    );
    expect(window.hasOlderMessages).toBe(false);
  });

  test('keeps all surviving rows when the oldest turn is deleted from a complete head page', async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const sessionId = 'delete-oldest-turn';
    const history = makeTestMessages(sessionId, 16).map((row, index) => ({
      ...row,
      id: `${row.role === 'user' ? 'U' : 'A'}${Math.floor(index / 2) + 1}`,
    }));
    let persisted = history.slice(0, 12);
    mockGet.mockImplementation(async (_url, options) => {
      const items = persisted.toReversed().slice(0, options?.query?.limit ?? 12);
      return items.length < persisted.length ? { items, nextCursor: 'older' } : { items };
    });
    let window!: ReturnType<typeof useAgentMessageHistoryWindow>;
    function Probe() {
      const current = useAgentMessageHistoryWindow(sessionId);
      useLayoutEffect(() => {
        window = current;
      });
      return null;
    }
    const refresh = () =>
      act(async () => {
        await queryClient.invalidateQueries({
          queryKey: queryKeys.agentSessions.messages(sessionId),
        });
        await settle();
      });

    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await act(settle);
    await act(async () => window.loadOlder());
    await act(async () => window.loadOlder());
    persisted = history;
    await refresh();
    expect(window.messages).toHaveLength(16);
    expect(window.hasOlderMessages).toBe(false);

    mockGet.mockClear();
    persisted = history.slice(2);
    await refresh();
    const ids = window.messages.map(({ id }) => id);
    expect({
      count: ids.length,
      ids,
      missingSurvivors: persisted.map(({ id }) => id).filter((id) => !ids.includes(id)),
      hasOlderMessages: window.hasOlderMessages,
      requestedLimits: mockGet.mock.calls.map(([, options]) => options?.query?.limit),
    }).toEqual({
      count: 14,
      ids: persisted.map(({ id }) => id),
      missingSurvivors: [],
      hasOlderMessages: false,
      requestedLimits: [28],
    });
  });

  test('falls back cleanly to an initial page when the previous head anchor is gone after branch change', async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const sessionId = 'missing-anchor';
    const branchA = makeTestMessages(sessionId, 24, 'a');
    const branchB = makeTestMessages(sessionId, 50, 'b');
    let useBranchB = false;

    mockGet.mockImplementation(async (_url, options) => {
      const limit = options?.query?.limit ?? 12;
      const source = useBranchB ? branchB : branchA;
      const newestFirst = source.toReversed();
      if (!options?.query?.cursor) {
        const items = newestFirst.slice(0, limit);
        return source.length > items.length
          ? { items, nextCursor: `cursor-${source.length - items.length}` }
          : { items };
      }
      const offset = Number(options.query.cursor.replace('cursor-', ''));
      const items = source.slice(0, offset).toReversed().slice(0, limit);
      const remaining = offset - items.length;
      return remaining > 0 ? { items, nextCursor: `cursor-${remaining}` } : { items };
    });

    let window!: ReturnType<typeof useAgentMessageHistoryWindow>;
    function Probe() {
      const current = useAgentMessageHistoryWindow(sessionId);
      useLayoutEffect(() => {
        window = current;
      });
      return null;
    }

    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await act(settle);
    expect(window.messages.at(-1)?.id).toBe('a-23');

    useBranchB = true;
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentSessions.messages(sessionId),
      });
      await settle();
    });

    // Bounded scan stops after 1 older chunk, then falls back cleanly to limit: 12.
    expect(mockGet).toHaveBeenCalledTimes(4);
    expect(mockGet).toHaveBeenLastCalledWith(
      `/agent-sessions/${sessionId}/messages`,
      expect.objectContaining({
        query: expect.objectContaining({ limit: 12 }),
      }),
    );
    expect(window.messages.map((message) => message.id)).toEqual(['b-46', 'b-47', 'b-48', 'b-49']);
    expect(window.hasUnfetchedOlderMessages).toBe(true);
  });

  test('resets a paginated live-edge window in one head request after explicit branch selection', async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const sessionId = 'explicit-branch';
    let history = makeTestMessages(sessionId, 24, 'a');
    const branch = makeTestMessages(sessionId, 24, 'b');
    const prefix = queryKeys.agentSessions.messages(sessionId);
    let refresh: Promise<void> | undefined;
    const protocol: Partial<AgentProtocol> = {
      selectMessage: async ({ messageId }) => {
        history = branch;
        return {
          agentId: 'agent',
          id: sessionId,
          name: '',
          isNameManuallyEdited: false,
          forkBoundaryMessageId: null,
          forkedFromSessionId: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          activeNodeId: messageId,
        };
      },
    };
    const chatClient = new AgentSessionChatClient(protocol as AgentProtocol, {
      onBranchSelected: (id) => resetAgentMessageHistoryHead(queryClient, id),
      onTranscriptChanged: () => {
        refresh = queryClient.invalidateQueries({ queryKey: prefix });
      },
    });
    mockGet.mockImplementation(async (_url, options) => {
      const query = options?.query;
      const end = query?.cursor ? Number(query.cursor) : history.length;
      const start = Math.max(0, end - (query?.limit ?? 12));
      return {
        items: history.slice(start, end).toReversed(),
        ...(start ? { nextCursor: String(start) } : {}),
      };
    });

    let window!: ReturnType<typeof useAgentMessageHistoryWindow>;
    function Probe() {
      const current = useAgentMessageHistoryWindow(sessionId);
      useLayoutEffect(() => {
        window = current;
      });
      return null;
    }
    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await act(settle);
    const loadOlderPage = async () => {
      // Reveal the 12 loaded rows before asking for the next server page.
      for (let step = 0; step < 3; step++) {
        await act(async () => {
          await window.loadOlder();
          await settle();
        });
      }
    };
    await loadOlderPage();
    expect(mockGet.mock.calls.some(([, options]) => options?.query?.cursor === '12')).toBe(true);

    mockGet.mockClear();
    await act(async () => {
      await chatClient.selectMessage(sessionId, 'b-23');
      await refresh;
      await settle();
    });
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith(
      `/agent-sessions/${sessionId}/messages`,
      expect.objectContaining({ query: expect.objectContaining({ limit: 12 }) }),
    );
    expect(window.messages.at(-1)?.id).toBe('b-23');
    expect(window.hasUnfetchedOlderMessages).toBe(true);

    mockGet.mockClear();
    await loadOlderPage();
    expect(mockGet.mock.calls.some(([, options]) => options?.query?.cursor === '12')).toBe(true);
    chatClient.dispose();
  });

  test('grows past 12 messages on live-edge invalidation without inventing an older cursor when all history was loaded', async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const sessionId = 'grow-past-12';
    const history = makeTestMessages(sessionId, 14);
    let settledCount = 10;

    mockGet.mockImplementation(async (_url, options) => {
      const limit = options?.query?.limit ?? 12;
      const newestFirst = history.slice(0, settledCount).toReversed();
      const items = newestFirst.slice(0, limit);
      return newestFirst.length > limit ? { items, nextCursor: 'unexpected' } : { items };
    });

    let window!: ReturnType<typeof useAgentMessageHistoryWindow>;
    function Probe() {
      const current = useAgentMessageHistoryWindow(sessionId);
      useLayoutEffect(() => {
        window = current;
      });
      return null;
    }

    await act(async () => {
      renderer = create(
        <QueryClientProvider client={queryClient}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    await act(settle);

    await act(async () => {
      await window.loadOlder();
    });
    await act(async () => {
      await window.loadOlder();
    });
    expect(window.messages).toHaveLength(10);
    expect(window.hasOlderMessages).toBe(false);

    settledCount = 14;
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.agentSessions.messages(sessionId),
      });
      await settle();
    });

    expect(window.messages.map((message) => message.id)).toEqual(
      history.map((message) => message.id),
    );
    expect(window.hasOlderMessages).toBe(false);
    expect(window.hasUnfetchedOlderMessages).toBe(false);
  });
});
