import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type {
  AgentRef,
  AgentSummary,
  CatalogPage,
  ConversationSource,
  ConversationSummary,
} from '../contracts';
import { createConversationState } from '../conversationState';
import { useConversationAgents, useConversationSessions } from '../useConversationCatalog';

let mockSource: ConversationSource;
jest.mock('../ConversationSourceBoundary', () => ({
  useConversationSource: () => mockSource,
  useConversationSourceState: () => {
    const { useSyncExternalStore } = jest.requireActual('react');
    return useSyncExternalStore(mockSource.state.subscribe, mockSource.state.getSnapshot);
  },
}));
const results = new Map<string, ReturnType<typeof useConversationAgents>>();
function Consumer({ id }: { id: string }) {
  results.set(id, useConversationAgents());
  return null;
}
let sessions: ReturnType<typeof useConversationSessions>;
function Sessions({
  agent,
  enabled = true,
  includeBranches = false,
}: {
  agent?: AgentRef;
  enabled?: boolean;
  includeBranches?: boolean;
}) {
  const current = useConversationSessions(agent, enabled, { includeBranches });
  useEffect(() => {
    sessions = current;
  });
  return null;
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function waitForCatalog(id: string) {
  const deadline = Date.now() + 1000;
  while (!results.get(id)?.isSuccess && Date.now() < deadline) await act(tick);
  expect(results.get(id)?.isSuccess).toBe(true);
}

describe('catalog consumer ownership', () => {
  let tree: ReactTestRenderer;
  let query: QueryClient;
  let state: ReturnType<
    typeof createConversationState<ReturnType<ConversationSource['state']['getSnapshot']>>
  >;
  const requests: { signal: AbortSignal; resolve(value: CatalogPage<AgentSummary>): void }[] = [];
  beforeEach(() => {
    results.clear();
    requests.length = 0;
    state = createConversationState<ReturnType<ConversationSource['state']['getSnapshot']>>({
      availability: { state: 'enabled' },
    });
    mockSource = {
      scope: 'scope',
      ref: { kind: 'desktop', connectionId: 'pc' },
      state,
      catalog: {
        cacheScope: 'binding',
        listAgents: jest.fn(
          (_cursor, signal: AbortSignal) =>
            new Promise((resolve) => requests.push({ signal, resolve })),
        ),
      },
    } as unknown as ConversationSource;
    query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });
  afterEach(async () => {
    await act(async () => tree?.unmount());
    query.clear();
  });
  function render(second = true) {
    return (
      <QueryClientProvider client={query}>
        {second ? <Consumer key="a" id="a" /> : null}
        <Consumer key="b" id="b" />
      </QueryClientProvider>
    );
  }
  it('discovers a desktop-created task result and refreshes again when its list reopens', async () => {
    jest.useFakeTimers();
    const result = {
      ref: { source: mockSource.ref, sessionId: 'scheduled-result' },
      agentId: 'a',
      title: 'Daily scheduled report',
      updatedAt: '2026-11-12T01:00:00.000Z',
    };
    const read = jest.fn(async () => ({ items: [] as (typeof result)[] }));
    mockSource.catalog.listSessions = read;
    const renderSessions = (enabled = true) => (
      <QueryClientProvider client={query}>
        <Sessions enabled={enabled} />
      </QueryClientProvider>
    );
    try {
      await act(async () => {
        tree = create(renderSessions());
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(read).toHaveBeenCalledTimes(1);
      read.mockResolvedValue({ items: [result] });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(15_000);
      });
      expect(read).toHaveBeenCalledTimes(2);
      // Deliver Query's batched notification after the poll completes.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1);
      });
      expect(sessions.items).toEqual([result]);
      await act(async () => tree.update(renderSessions(false)));
      const reads = read.mock.calls.length;
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30_000);
      });
      expect(read).toHaveBeenCalledTimes(reads);
      await act(async () => tree.update(renderSessions()));
      expect(read).toHaveBeenCalledTimes(reads + 1);
    } finally {
      await act(async () => tree?.unmount());
      query.clear();
      jest.useRealTimers();
    }
  });
  it('keeps local session lists on their existing event-driven refresh policy', async () => {
    jest.useFakeTimers();
    mockSource = { ...mockSource, ref: { kind: 'local' } };
    const read = jest.fn(async () => ({ items: [] }));
    mockSource.catalog.listSessions = read;
    try {
      await act(async () => {
        tree = create(
          <QueryClientProvider client={query}>
            <Sessions />
          </QueryClientProvider>,
        );
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(read).toHaveBeenCalledTimes(1);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(45_000);
      });
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => tree?.unmount());
      query.clear();
      jest.useRealTimers();
    }
  });
  it('reuses a fresh subscribed catalog when its consumer remounts', async () => {
    mockSource = { ...mockSource, ref: { kind: 'local' } };
    const read = jest.fn(async () => ({ items: [] }));
    mockSource.catalog.listSessions = read;
    mockSource.catalog.subscribe = () => () => {};
    const renderSessions = (mounted: boolean) => (
      <QueryClientProvider client={query}>{mounted ? <Sessions /> : null}</QueryClientProvider>
    );

    await act(async () => {
      tree = create(renderSessions(true));
    });
    for (let i = 0; i < 20 && !sessions.isSuccess; i++) await act(tick);
    expect(sessions.isSuccess).toBe(true);

    await act(async () => tree.update(renderSessions(false)));
    await act(async () => tree.update(renderSessions(true)));

    expect(read).toHaveBeenCalledTimes(1);
  });

  it('keeps subscribed local agent sessions fresh across collapse/re-expand and refreshes only after a catalog change', async () => {
    jest.useFakeTimers();
    const listeners = new Set<(kind: 'agents' | 'sessions') => void>();
    const agentRef = 'agent-a' as AgentRef;
    mockSource = { ...mockSource, ref: { kind: 'local' } };
    const listAgents = jest.fn(async () => ({ items: [] }));
    const listSessions = jest.fn(async () => ({
      items: [{ ref: { source: mockSource.ref, sessionId: 's1' }, title: 'Initial' }],
    }));
    mockSource.catalog.listAgents = listAgents;
    mockSource.catalog.listSessions = listSessions;
    mockSource.catalog.subscribe = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const renderGroups = (expanded: boolean) => (
      <QueryClientProvider client={query}>
        <Consumer id="agents" />
        {expanded ? <Sessions agent={agentRef} /> : null}
      </QueryClientProvider>
    );

    try {
      await act(async () => {
        tree = create(renderGroups(true));
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(listAgents).toHaveBeenCalledTimes(1);
      expect(listSessions).toHaveBeenCalledTimes(1);
      expect(listeners.size).toBe(1);

      // Collapse for 2 minutes with no changes, then expand again: cache stays fresh with zero re-queries.
      await act(async () => tree.update(renderGroups(false)));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(120_000);
      });
      await act(async () => tree.update(renderGroups(true)));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(listSessions).toHaveBeenCalledTimes(1);

      // Collapse, emit a real sessions change while collapsed (no eager refetch), then re-expand to refresh once.
      await act(async () => tree.update(renderGroups(false)));
      listSessions.mockResolvedValue({
        items: [{ ref: { source: mockSource.ref, sessionId: 's2' }, title: 'Updated' }],
      });
      await act(async () => {
        for (const listener of listeners) listener('sessions');
        await jest.advanceTimersByTimeAsync(350);
      });
      expect(listSessions).toHaveBeenCalledTimes(1);

      await act(async () => tree.update(renderGroups(true)));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(listSessions).toHaveBeenCalledTimes(2);
      expect(sessions.items[0]?.title).toBe('Updated');
    } finally {
      await act(async () => tree?.unmount());
      query.clear();
      jest.useRealTimers();
    }
  });

  it.each([
    [{ kind: 'desktop', connectionId: 'pc' }, 2],
    [{ kind: 'local' }, 1],
  ] as const)(
    'refreshes the agent catalog according to the subscribed source %j on remount',
    async (ref, expectedReads) => {
      mockSource = { ...mockSource, ref };
      mockSource.catalog.subscribe = () => () => {};

      await act(async () => {
        tree = create(render(false));
      });
      await act(async () => requests[0].resolve({ items: [] }));
      await waitForCatalog('b');
      expect(results.get('b')?.isStale).toBe(false);
      await act(async () =>
        tree.update(<QueryClientProvider client={query}>{null}</QueryClientProvider>),
      );
      await act(async () => tree.update(render(false)));

      expect(results.get('b')?.isSuccess).toBe(true);
      expect(requests).toHaveLength(expectedReads);
    },
  );

  it('switches between independent flat and grouped session caches', async () => {
    mockSource = { ...mockSource, ref: { kind: 'local' } };
    const root = { ref: { source: mockSource.ref, sessionId: 'root' }, title: 'Main' };
    const branch = {
      ref: { source: mockSource.ref, sessionId: 'branch' },
      title: 'Branch',
      forkedFromSessionId: 'root',
    };
    mockSource.catalog.listSessions = jest.fn(
      async ({
        includeBranches,
      }: Parameters<ConversationSource['catalog']['listSessions']>[0]) => ({
        items: includeBranches ? [branch, root] : [root],
      }),
    );
    const renderSessions = (includeBranches: boolean) => (
      <QueryClientProvider client={query}>
        <Sessions includeBranches={includeBranches} />
      </QueryClientProvider>
    );
    await act(async () => {
      tree = create(renderSessions(false));
    });
    for (let i = 0; i < 20 && !sessions.isSuccess; i++) await act(tick);
    expect(sessions.items).toEqual([root]);

    await act(async () => tree.update(renderSessions(true)));
    for (let i = 0; i < 20 && !sessions.isSuccess; i++) await act(tick);
    expect(sessions.items).toEqual([branch, root]);

    await act(async () => tree.update(renderSessions(false)));
    expect(sessions.items).toEqual([root]);
    expect(query.getQueryCache().getAll()).toHaveLength(2);
  });
  it.each(['synchronizing', 'offline', 'suspended'] as const)(
    'waits without loading while the source is %s, then loads after connecting',
    async (reason) => {
      state.set({ availability: { state: 'disabled', reason } });
      await act(async () => {
        tree = create(render(false));
      });
      expect(requests).toHaveLength(0);
      expect(results.get('b')?.isLoading).toBe(false);

      await act(async () => state.set({ availability: { state: 'enabled' } }));
      expect(requests).toHaveLength(1);
      expect(results.get('b')?.isLoading).toBe(true);
      await act(async () => {
        requests[0].resolve({ items: [] });
        await tick();
      });
      await waitForCatalog('b');
      expect(results.get('b')?.isLoading).toBe(false);
    },
  );
  it('stops reporting loading when the source disconnects before a read settles', async () => {
    await act(async () => {
      tree = create(render(false));
    });
    expect(results.get('b')?.isLoading).toBe(true);
    await act(async () => state.set({ availability: { state: 'disabled', reason: 'offline' } }));
    expect(results.get('b')?.isLoading).toBe(false);
    expect(results.get('b')?.items).toEqual([]);
  });
  it('shares one request and keeps it alive when one reader exits', async () => {
    await act(async () => {
      tree = create(render());
    });
    expect(requests).toHaveLength(1);
    await act(async () => tree.update(render(false)));
    expect(requests[0].signal.aborted).toBe(false);
    await act(async () => {
      requests[0].resolve({
        items: [
          {
            id: 'a',
            ref: 'agent' as AgentSummary['ref'],
            name: 'Visible',
            configuration: 'unknown',
          },
        ],
      });
      await tick();
    });
    await waitForCatalog('b');
    expect(results.get('b')?.items[0].name).toBe('Visible');
    expect(query.getQueryCache().getAll()).toHaveLength(1);
  });
  it('retains metadata across remounts and refreshes it in the background', async () => {
    await act(async () => {
      tree = create(render(false));
    });
    await act(async () => {
      requests[0].resolve({
        items: [
          {
            id: 'a',
            ref: 'agent' as AgentSummary['ref'],
            name: 'Cached',
            emoji: '🧑🏽‍💻',
            configuration: 'unknown',
          },
        ],
      });
      await tick();
    });
    await waitForCatalog('b');
    await act(async () => tree.unmount());
    expect(query.getQueryCache().getAll()[0].state.data).toBeDefined();
    // A new runtime generation with the same pairing/grant reuses only metadata.
    mockSource = { ...mockSource, scope: 'replacement' as ConversationSource['scope'] };
    await act(async () => {
      tree = create(render(false));
    });
    expect(results.get('b')?.items[0]).toMatchObject({ name: 'Cached', emoji: '🧑🏽‍💻' });
    expect(requests).toHaveLength(2);
    await act(async () => {
      requests[1].resolve({
        items: [
          {
            id: 'a',
            ref: 'agent' as AgentSummary['ref'],
            name: 'Updated',
            configuration: 'unknown',
          },
        ],
      });
      await tick();
    });
    for (let i = 0; i < 20 && results.get('b')?.items[0]?.name !== 'Updated'; i++) await act(tick);
    expect(results.get('b')?.items[0]?.name).toBe('Updated');
  });
  it('cancels the last reader and never installs its late response', async () => {
    await act(async () => {
      tree = create(render(false));
    });
    await act(async () => tree.unmount());
    expect(requests[0].signal.aborted).toBe(true);
    await act(async () => {
      requests[0].resolve({
        items: [
          { id: 'a', ref: 'agent' as AgentSummary['ref'], name: 'Late', configuration: 'unknown' },
        ],
      });
      await tick();
    });
    expect(
      query
        .getQueryCache()
        .getAll()
        .every((entry) => entry.state.data === undefined),
    ).toBe(true);
  });
  it('does not expose a cached catalog to a replacement grant or another desktop', async () => {
    await act(async () => {
      tree = create(render(false));
    });
    await act(async () => {
      requests[0].resolve({
        items: [
          {
            id: 'a',
            ref: 'agent' as AgentSummary['ref'],
            name: 'Private',
            configuration: 'unknown',
          },
        ],
      });
      await tick();
    });
    await waitForCatalog('b');
    await act(async () => tree.unmount());
    mockSource = {
      ...mockSource,
      catalog: { ...mockSource.catalog, cacheScope: 'new-grant' as ConversationSource['scope'] },
    };
    await act(async () => {
      tree = create(render(false));
    });
    expect(results.get('b')?.items).toEqual([]);
    await act(async () => tree.unmount());
    mockSource = {
      ...mockSource,
      ref: { kind: 'desktop', connectionId: 'other' },
      catalog: { ...mockSource.catalog, cacheScope: 'binding' as ConversationSource['scope'] },
    };
    await act(async () => {
      tree = create(render(false));
    });
    expect(results.get('b')?.items).toEqual([]);
  });
  it('hides and evicts a retired source instead of reusing its catalog', async () => {
    await act(async () => {
      tree = create(render(false));
    });
    await act(async () => {
      requests[0].resolve({
        items: [
          {
            id: 'a',
            ref: 'agent' as AgentSummary['ref'],
            name: 'Private',
            configuration: 'unknown',
          },
        ],
      });
      await tick();
    });
    await waitForCatalog('b');
    expect(results.get('b')?.items).toHaveLength(1);
    await act(async () =>
      state.set({ availability: { state: 'disabled', reason: 'not-authorized' } }),
    );
    expect(results.get('b')?.items).toEqual([]);
    expect(
      query
        .getQueryCache()
        .getAll()
        .every((entry) => entry.state.data === undefined),
    ).toBe(true);
  });
  it('coalesces metadata changes and releases the session list on retirement', async () => {
    const listeners = new Set<(kind: 'agents' | 'sessions') => void>();
    mockSource = { ...mockSource, ref: { kind: 'local' } };
    const makePage = (title: string) => ({
      items: [{ ref: { source: mockSource.ref, sessionId: 'selected' }, agentId: 'agent', title }],
    });
    const listSessions = jest.fn(async () => makePage('Before'));
    mockSource.catalog.listSessions = listSessions;
    mockSource.catalog.subscribe = (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    };
    await act(async () => {
      tree = create(
        <QueryClientProvider client={query}>
          <Sessions />
        </QueryClientProvider>,
      );
    });
    for (let i = 0; i < 20 && !sessions.items[0]; i++) await act(tick);
    expect(sessions.items[0]?.title).toBe('Before');
    listSessions.mockResolvedValue(makePage('After'));
    await act(async () => {
      for (const listener of listeners) {
        listener('agents');
        listener('sessions');
        listener('sessions');
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    for (let i = 0; i < 20 && sessions.items[0]?.title !== 'After'; i++) await act(tick);
    expect(sessions.items[0]?.title).toBe('After');
    expect(listSessions).toHaveBeenCalledTimes(2);
    await act(async () => state.set({ availability: { state: 'disabled', reason: 'retired' } }));
    expect(sessions.data).toBeUndefined();
    expect(
      query
        .getQueryCache()
        .getAll()
        .every((entry) => entry.state.data === undefined),
    ).toBe(true);
    await act(async () => {
      for (const listener of listeners) listener('sessions');
      tree.unmount();
    });
    expect(listeners.size).toBe(0);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    expect(listSessions).toHaveBeenCalledTimes(2);
  });

  it('invalidates only the affected agent session list when a change is scoped by agent ref', async () => {
    const agentA = 'agent-a' as AgentRef;
    const agentB = 'agent-b' as AgentRef;
    const listeners = new Set<(kind: 'agents' | 'sessions', agent?: AgentRef) => void>();
    mockSource = { ...mockSource, ref: { kind: 'team', bindingId: 'enterprise' } };
    const listSessions = jest.fn(async ({ agent }: { agent?: AgentRef }) => ({
      items: [{ ref: { source: mockSource.ref, sessionId: `s-${agent}` }, title: String(agent) }],
    }));
    mockSource.catalog.listSessions = listSessions;
    mockSource.catalog.subscribe = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };

    function AgentSessions({ id }: { id: AgentRef }) {
      useConversationSessions(id, true);
      return null;
    }

    await act(async () => {
      tree = create(
        <QueryClientProvider client={query}>
          <AgentSessions id={agentA} />
          <AgentSessions id={agentB} />
        </QueryClientProvider>,
      );
    });
    for (let i = 0; i < 20 && listSessions.mock.calls.length < 2; i++) await act(tick);
    expect(listSessions).toHaveBeenCalledTimes(2);
    listSessions.mockClear();

    await act(async () => {
      for (const listener of listeners) listener('sessions', agentA);
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    for (let i = 0; i < 20 && listSessions.mock.calls.length < 1; i++) await act(tick);

    expect(listSessions).toHaveBeenCalledTimes(1);
    expect(listSessions.mock.calls[0][0]).toMatchObject({ agent: agentA });
  });

  it('supersedes an in-flight team refetch when a scoped session invalidation fires', async () => {
    const agentA = 'agent-a' as AgentRef;
    const listeners = new Set<(kind: 'agents' | 'sessions', agent?: AgentRef) => void>();
    const pendingRefetch = Promise.withResolvers<CatalogPage<ConversationSummary>>();
    let staleSignal!: AbortSignal;
    let callCount = 0;

    mockSource = { ...mockSource, ref: { kind: 'team', bindingId: 'enterprise' } };
    const listSessions = jest.fn(
      async (_filter: { agent?: AgentRef }, _cursor: unknown, signal: AbortSignal) => {
        callCount++;
        if (callCount === 1) {
          return {
            items: [
              { ref: { source: mockSource.ref, sessionId: 's1' }, title: 's1' },
              { ref: { source: mockSource.ref, sessionId: 's2' }, title: 's2' },
            ],
          };
        }
        if (callCount === 2) {
          staleSignal = signal;
          return pendingRefetch.promise;
        }
        return {
          items: [{ ref: { source: mockSource.ref, sessionId: 's2' }, title: 's2' }],
        };
      },
    );
    mockSource.catalog.listSessions = listSessions;
    mockSource.catalog.subscribe = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };

    await act(async () => {
      tree = create(
        <QueryClientProvider client={query}>
          <Sessions agent={agentA} />
        </QueryClientProvider>,
      );
    });
    for (let i = 0; i < 20 && sessions.items.length !== 2; i++) await act(tick);
    expect(sessions.items.map((item) => item.ref.sessionId)).toEqual(['s1', 's2']);

    void sessions.refetch();
    for (let i = 0; i < 20 && listSessions.mock.calls.length < 2; i++) await act(tick);
    expect(staleSignal.aborted).toBe(false);

    await act(async () => {
      for (const listener of listeners) listener('sessions', agentA);
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    expect(staleSignal.aborted).toBe(true);

    await act(async () => {
      pendingRefetch.resolve({
        items: [
          { ref: { source: mockSource.ref, sessionId: 's1' }, title: 's1' },
          { ref: { source: mockSource.ref, sessionId: 's2' }, title: 's2' },
        ],
      });
      await tick();
    });
    for (let i = 0; i < 20 && sessions.items.length !== 1; i++) await act(tick);
    expect(sessions.items.map((item) => item.ref.sessionId)).toEqual(['s2']);
  });
});
