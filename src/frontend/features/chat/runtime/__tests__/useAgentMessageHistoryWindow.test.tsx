import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { queryKeys } from '@/frontend/data';
import type { AgentMessageView, AgentProtocol } from '@/shared/contracts/agent';
import {
  type AgentSessionMessagePage,
  type ListAgentSessionMessagesQuery,
  ListAgentSessionMessagesQuerySchema,
} from '@/shared/data/api/schemas/agentSessionMessages';

import { AgentSessionChatClient } from '../AgentSessionChatClient';
import {
  markDeletedMessagesInHistory,
  type MessageNavigation,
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

  async function mountHistoryWindow(sessionId: string, navigation?: MessageNavigation) {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let window!: ReturnType<typeof useAgentMessageHistoryWindow>;
    function Probe() {
      const current = useAgentMessageHistoryWindow(sessionId, navigation);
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
    const prefix = queryKeys.agentSessions.messages(sessionId);
    const [query] = queryClient.getQueryCache().findAll({ queryKey: prefix });
    return {
      visibleIds: () => window.messages.map(({ id }) => id),
      window: () => window,
      queryKey: query!.queryKey,
      data: () =>
        queryClient.getQueryData<{
          pages: AgentSessionMessagePage[];
          deletedIds?: readonly string[];
        }>(query!.queryKey),
      refresh: () => queryClient.invalidateQueries({ queryKey: prefix }),
      loadOlder: () =>
        act(async () => {
          await window.loadOlder();
          await settle();
        }),
    };
  }

  test('retains the located message when deleting the turn anchoring the first newer page', async () => {
    const sessionId = 'delete-newer-cursor';
    const messages = makeTestMessages(sessionId, 36);
    let remaining = messages;
    const cursorFor = (message: AgentMessageView) =>
      `${Date.parse(message.createdAt)}:${message.id}`;
    mockGet.mockImplementation(async (_url, options) => {
      const {
        aroundMessageId,
        cursor,
        direction,
        limit = 12,
      } = ListAgentSessionMessagesQuerySchema.parse(options?.query ?? {});
      const boundary = remaining.findIndex((message) => cursorFor(message) === cursor);
      if (cursor && boundary === -1) return { items: [] };

      let start: number;
      let end: number;
      if (aroundMessageId) {
        const target = remaining.findIndex(({ id }) => id === aroundMessageId);
        if (target === -1) throw new Error(`Missing around target ${aroundMessageId}`);
        const olderCount = Math.floor((limit - 1) / 2);
        start = Math.max(0, target - olderCount);
        end = Math.min(remaining.length, target + limit - olderCount);
      } else if (direction === 'newer') {
        start = boundary + 1;
        end = Math.min(remaining.length, start + limit);
      } else {
        end = cursor ? boundary : remaining.length;
        start = Math.max(0, end - limit);
      }
      const items = remaining.slice(start, end).toReversed();
      return {
        items,
        ...(items.length && start > 0 ? { nextCursor: cursorFor(items.at(-1)!) } : {}),
        ...(items.length && end < remaining.length ? { previousCursor: cursorFor(items[0]!) } : {}),
      };
    });

    const history = await mountHistoryWindow(sessionId, { messageId: 'm-17', aroundMode: 'exact' });
    await history.loadOlder();
    await act(async () => {
      await history.window().loadNewer();
      await settle();
    });
    const deletedCursor = cursorFor(messages[23]!);
    expect(mockGet.mock.lastCall?.[1]?.query).toMatchObject({
      cursor: deletedCursor,
      direction: 'newer',
    });
    expect(history.visibleIds()).toEqual(messages.map(({ id }) => id));

    remaining = messages.filter(({ turnId }) => turnId !== 't-11');
    mockGet.mockClear();
    await act(async () => {
      markDeletedMessagesInHistory(queryClient, sessionId, ['m-22', 'm-23']);
      await history.refresh();
      await settle();
    });
    expect(history.window().error).toBeUndefined();
    expect(history.visibleIds()).toEqual(remaining.map(({ id }) => id));
    expect(mockGet.mock.calls.map(([, options]) => options?.query?.cursor)).not.toContain(
      deletedCursor,
    );

    await act(async () => {
      await history.refresh();
      await settle();
    });
    expect(history.visibleIds()).toEqual(remaining.map(({ id }) => id));
  });

  test('hides consecutive committed deletions before refresh and keeps the second hidden through a stale response', async () => {
    const sessionId = 'committed-deletions';
    const messages = makeTestMessages(sessionId, 8);
    mockGet.mockResolvedValueOnce({ items: messages.toReversed() });
    const history = await mountHistoryWindow(sessionId);
    await history.loadOlder();
    expect(history.visibleIds()).toEqual(messages.map(({ id }) => id));
    const initialPages = history.data()?.pages;
    const first = Promise.withResolvers<AgentSessionMessagePage>();
    mockGet.mockReturnValueOnce(first.promise);
    let refetch: Promise<void> | undefined;
    try {
      await act(async () => {
        markDeletedMessagesInHistory(queryClient, sessionId, ['m-0', 'm-1']);
        refetch = history.refresh();
        await settle();
      });
      expect(history.visibleIds()).toEqual(['m-2', 'm-3', 'm-4', 'm-5', 'm-6', 'm-7']);
      expect(history.data()?.pages).toBe(initialPages);

      await act(async () => {
        markDeletedMessagesInHistory(queryClient, sessionId, ['m-2', 'm-3']);
        await settle();
      });
      expect(history.visibleIds()).toEqual(['m-4', 'm-5', 'm-6', 'm-7']);
      expect(history.data()?.deletedIds).toEqual(['m-0', 'm-1', 'm-2', 'm-3']);
    } finally {
      await act(async () => {
        first.resolve({ items: messages.slice(2).toReversed() });
        await refetch;
        await settle();
      });
    }
    expect(history.visibleIds()).toEqual(['m-4', 'm-5', 'm-6', 'm-7']);
    expect(history.data()?.deletedIds).toEqual(['m-2', 'm-3']);

    mockGet.mockResolvedValueOnce({ items: messages.slice(4).toReversed() });
    await act(async () => {
      await history.refresh();
      await settle();
    });
    expect(history.visibleIds()).toEqual(['m-4', 'm-5', 'm-6', 'm-7']);
    expect(history.data()).not.toHaveProperty('deletedIds');
  });

  test('preserves all 14 remaining messages after deleting the oldest turn from a grown 16-message head', async () => {
    const sessionId = 'delete-from-grown-head';
    const messages = makeTestMessages(sessionId, 16);
    let settled = messages.slice(0, 10);
    mockGet.mockImplementation(async (_url, options) => {
      const limit = options?.query?.limit ?? 12;
      const items = settled.toReversed().slice(0, limit);
      return items.length < settled.length ? { items, nextCursor: items.at(-1)!.id } : { items };
    });
    const history = await mountHistoryWindow(sessionId);
    await history.loadOlder();
    await history.loadOlder();
    for (const count of [12, 14, 16]) {
      settled = messages.slice(0, count);
      await act(async () => {
        await history.refresh();
        await settle();
      });
    }
    expect(history.visibleIds()).toEqual(messages.map(({ id }) => id));
    expect(history.window().hasOlderMessages).toBe(false);

    settled = messages.slice(2);
    await act(async () => {
      markDeletedMessagesInHistory(queryClient, sessionId, ['m-0', 'm-1']);
      await history.refresh();
      await settle();
    });
    expect(history.visibleIds()).toEqual(settled.map(({ id }) => id));
    expect(history.data()?.pages[0]?.nextCursor).toBeUndefined();
    expect(history.window().hasOlderMessages).toBe(false);
  });

  test.each([
    { scenario: 'the head boundary turn', deletedFrom: 30, deletedTo: 32, nextCursor: 'm-16' },
    { scenario: 'the entire head', deletedFrom: 30, deletedTo: 42, nextCursor: 'm-18' },
  ])(
    'uses fresh cursors and loads all remaining pages after deleting $scenario',
    async ({ deletedFrom, deletedTo, nextCursor }) => {
      const sessionId = 'delete-head-cursor';
      const messages = makeTestMessages(sessionId, 42);
      let remaining = messages;
      mockGet.mockImplementation(async (_url, options) => {
        const { cursor, limit = 8 } = options?.query ?? {};
        const end = cursor ? remaining.findIndex(({ id }) => id === cursor) : remaining.length;
        if (end < 0) throw new Error(`Invalid cursor ${cursor}`);
        const items = remaining.slice(0, end).toReversed().slice(0, limit);
        return end > items.length ? { items, nextCursor: items.at(-1)!.id } : { items };
      });
      const history = await mountHistoryWindow(sessionId);
      await history.loadOlder();
      await history.loadOlder();
      await history.loadOlder();
      expect(history.data()?.pages.map((page) => page.nextCursor)).toEqual(['m-30', 'm-18']);

      const deletedIds = messages.slice(deletedFrom, deletedTo).map(({ id }) => id);
      remaining = messages.filter(({ id }) => !deletedIds.includes(id));
      mockGet.mockClear();
      await act(async () => {
        markDeletedMessagesInHistory(queryClient, sessionId, deletedIds);
        await history.refresh();
        await settle();
      });
      expect(history.window().error).toBeUndefined();
      expect(history.data()?.pages[0]?.nextCursor).toBe(nextCursor);
      expect(mockGet.mock.calls.map(([, options]) => options?.query?.cursor)).toEqual([
        undefined,
        nextCursor,
      ]);
      for (let index = 0; index < 12 && history.window().hasOlderMessages; index++) {
        await history.loadOlder();
      }
      expect(history.window().error).toBeUndefined();
      expect(history.visibleIds()).toEqual(remaining.map(({ id }) => id));
      expect(history.window().hasOlderMessages).toBe(false);
    },
  );

  test('re-anchors an around-message window onto a surviving message when its target is deleted', async () => {
    const sessionId = 'delete-around-target';
    const messages = makeTestMessages(sessionId, 6);
    let remaining = messages;
    mockGet.mockImplementation(async (_url, options) => {
      const { aroundMessageId } = options?.query ?? {};
      if (aroundMessageId && !remaining.some(({ id }) => id === aroundMessageId)) {
        const error = new Error('Message not found') as Error & { code: string };
        error.code = 'NOT_FOUND';
        throw error;
      }
      return { items: remaining.toReversed() };
    });
    const history = await mountHistoryWindow(sessionId, {
      messageId: 'm-0',
      aroundMode: 'exact',
    });
    expect(history.visibleIds()).toEqual(messages.map(({ id }) => id));

    remaining = messages.slice(2);
    mockGet.mockClear();
    await act(async () => {
      markDeletedMessagesInHistory(queryClient, sessionId, ['m-0', 'm-1']);
      await history.refresh();
      await settle();
    });
    expect(history.window().error).toBeUndefined();
    expect(mockGet.mock.calls.map(([, options]) => options?.query?.aroundMessageId)).not.toContain(
      'm-0',
    );
    expect(history.visibleIds()).toEqual(remaining.map(({ id }) => id));
  });

  test('marks a cached around-message window without changing sibling query results', async () => {
    const sessionId = 'history-query-filters';
    const messages = makeTestMessages(sessionId, 2);
    mockGet.mockResolvedValueOnce({ items: messages.toReversed() });
    const history = await mountHistoryWindow(sessionId);
    const prefix = queryKeys.agentSessions.messages(sessionId);
    const aroundKey = [...prefix, { aroundMessageId: 'm-0', settledOnly: true }];
    queryClient.setQueryData(aroundKey, {
      pages: [{ items: messages }],
      pageParams: [{ aroundMessageId: 'm-0' }],
    });
    const siblingQueries = [
      { filter: { answers: true }, data: [{ id: 'm-0' }] },
      { filter: 'turns', data: [{ id: 't-0' }] },
      { filter: 'resources', data: [{ id: 'resource-0' }] },
      { filter: { reasoning: true, messageId: 'm-0', isStreaming: false }, data: 'reasoning' },
    ];
    for (const { filter, data } of siblingQueries)
      queryClient.setQueryData([...prefix, filter], data);

    await act(async () => {
      markDeletedMessagesInHistory(queryClient, sessionId, ['m-0', 'uncached']);
      await settle();
    });
    expect(history.visibleIds()).toEqual(['m-1']);
    expect(history.data()?.deletedIds).toEqual(['m-0']);
    expect(queryClient.getQueryData(aroundKey)).toEqual({
      pages: [{ items: messages }],
      pageParams: [{ aroundMessageId: 'm-1', boundaryMessageId: 'm-1', limit: 24 }],
      deletedIds: ['m-0'],
    });
    for (const { filter, data } of siblingQueries) {
      expect(queryClient.getQueryData([...prefix, filter])).toBe(data);
    }
  });
});
