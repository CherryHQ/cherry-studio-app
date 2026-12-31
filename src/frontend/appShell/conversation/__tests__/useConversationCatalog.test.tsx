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
import { retainLocalCatalogSubscription } from '../localCatalogSubscription';
import {
  useConversationAgents,
  useConversationPreview,
  useConversationSessionChildren,
  useConversationSessionPath,
  useConversationSessions,
} from '../useConversationCatalog';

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

  it('retains local catalog updates across source switches when observed by a provider-owned subscription', async () => {
    jest.useFakeTimers();
    const listeners = new Set<(kind: 'agents' | 'sessions', agent?: AgentRef) => void>();
    mockSource = { ...mockSource, ref: { kind: 'local' } };
    const listSessions = jest.fn(async () => ({
      items: [{ ref: { source: mockSource.ref, sessionId: 's1' }, title: 'Before import' }],
    }));
    mockSource.catalog.listSessions = listSessions;
    mockSource.catalog.subscribe = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const releaseProvider = retainLocalCatalogSubscription(query, mockSource);
    const renderLocal = (mounted: boolean) => (
      <QueryClientProvider client={query}>{mounted ? <Sessions /> : null}</QueryClientProvider>
    );

    try {
      await act(async () => {
        tree = create(renderLocal(true));
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(sessions.items[0]?.title).toBe('Before import');
      expect(listSessions).toHaveBeenCalledTimes(1);

      // Unmount all local UI consumers (e.g. switch sidebar to Desktop) and import sessions.
      await act(async () => tree.update(renderLocal(false)));
      expect(listeners.size).toBe(1);
      listSessions.mockResolvedValue({
        items: [{ ref: { source: mockSource.ref, sessionId: 's2' }, title: 'Imported' }],
      });
      await act(async () => {
        for (const listener of listeners) listener('sessions');
        await jest.advanceTimersByTimeAsync(350);
      });
      expect(listSessions).toHaveBeenCalledTimes(1);

      // Switch back to Phone: invalidated cache refetches once with the imported session.
      await act(async () => tree.update(renderLocal(true)));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(listSessions).toHaveBeenCalledTimes(2);
      expect(sessions.items[0]?.title).toBe('Imported');
    } finally {
      releaseProvider();
      await act(async () => tree?.unmount());
      query.clear();
      jest.useRealTimers();
    }
  });

  it('flushes queued invalidations and restores 30s staleness after an unobserved gap without a provider', async () => {
    jest.useFakeTimers();
    const listeners = new Set<(kind: 'agents' | 'sessions', agent?: AgentRef) => void>();
    mockSource = { ...mockSource, ref: { kind: 'local' } };
    const listSessions = jest.fn(async () => ({
      items: [{ ref: { source: mockSource.ref, sessionId: 's1' }, title: 'V1' }],
    }));
    mockSource.catalog.listSessions = listSessions;
    mockSource.catalog.subscribe = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const renderLocal = (mounted: boolean) => (
      <QueryClientProvider client={query}>{mounted ? <Sessions /> : null}</QueryClientProvider>
    );

    try {
      await act(async () => {
        tree = create(renderLocal(true));
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(listSessions).toHaveBeenCalledTimes(1);

      // Emit change and unmount before the 300ms debounce fires: pending invalidation must flush.
      listSessions.mockResolvedValue({
        items: [{ ref: { source: mockSource.ref, sessionId: 's2' }, title: 'V2' }],
      });
      await act(async () => {
        for (const listener of listeners) listener('sessions');
        await jest.advanceTimersByTimeAsync(100);
        tree.update(renderLocal(false));
      });
      expect(listeners.size).toBe(0);

      await act(async () => tree.update(renderLocal(true)));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(listSessions).toHaveBeenCalledTimes(2);
      expect(sessions.items[0]?.title).toBe('V2');

      // Unmount with no pending change and wait >30s unobserved: remount must recover via 30s staleTime.
      listSessions.mockResolvedValue({
        items: [{ ref: { source: mockSource.ref, sessionId: 's3' }, title: 'V3' }],
      });
      await act(async () => tree.update(renderLocal(false)));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(31_000);
      });
      await act(async () => tree.update(renderLocal(true)));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(listSessions).toHaveBeenCalledTimes(3);
      expect(sessions.items[0]?.title).toBe('V3');
    } finally {
      await act(async () => tree?.unmount());
      query.clear();
      jest.useRealTimers();
    }
  });

  it('preserves in-flight local pagination and applies concurrent changes once pagination settles', async () => {
    const listeners = new Set<(kind: 'agents' | 'sessions', agent?: AgentRef) => void>();
    const page2 = Promise.withResolvers<CatalogPage<ConversationSummary>>();
    const page2Started = Promise.withResolvers<AbortSignal>();
    let version = 1;
    mockSource = { ...mockSource, ref: { kind: 'local' } };
    const listSessions = jest.fn(
      async (_filter: { agent?: AgentRef }, cursor: unknown, signal: AbortSignal) => {
        if (!cursor) {
          return {
            items: [
              { ref: { source: mockSource.ref, sessionId: 's1' }, title: `Page1-v${version}` },
            ],
            next: 'cursor-2' as never,
          };
        }
        if (version === 1) {
          page2Started.resolve(signal);
          return page2.promise;
        }
        return {
          items: [{ ref: { source: mockSource.ref, sessionId: 's2' }, title: `Page2-v${version}` }],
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
          <Sessions />
        </QueryClientProvider>,
      );
    });
    for (let i = 0; i < 20 && sessions.items.length !== 1; i++) await act(tick);
    expect(sessions.items.map((item) => item.title)).toEqual(['Page1-v1']);

    const pagination = sessions.fetchNextPage();
    const page2Signal = await page2Started.promise;
    expect(page2Signal.aborted).toBe(false);

    // A mutation arrives while page 2 is still in flight: page 2 must NOT be cancelled.
    version = 2;
    await act(async () => {
      for (const listener of listeners) listener('sessions');
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    expect(page2Signal.aborted).toBe(false);

    // Page 2 finishes, then the follow-up invalidation refreshes both pages to v2.
    await act(async () => {
      page2.resolve({
        items: [{ ref: { source: mockSource.ref, sessionId: 's2' }, title: 'Page2-v1' }],
      });
      await pagination;
      await tick();
    });
    for (let i = 0; i < 40 && sessions.items[0]?.title !== 'Page1-v2'; i++) await act(tick);
    expect(sessions.items.map((item) => item.title)).toEqual(['Page1-v2', 'Page2-v2']);
  });

  it('keeps a collapsed group marked stale when an in-flight pagination settles after invalidation', async () => {
    const listeners = new Set<(kind: 'agents' | 'sessions', agent?: AgentRef) => void>();
    const page2 = Promise.withResolvers<CatalogPage<ConversationSummary>>();
    const page2Started = Promise.withResolvers<void>();
    let version = 1;
    mockSource = { ...mockSource, ref: { kind: 'local' } };
    const listSessions = jest.fn(async (_filter: { agent?: AgentRef }, cursor: unknown) => {
      if (!cursor) {
        return {
          items: [{ ref: { source: mockSource.ref, sessionId: 's1' }, title: `Page1-v${version}` }],
          next: 'cursor-2' as never,
        };
      }
      if (version === 1) {
        page2Started.resolve();
        return page2.promise;
      }
      return {
        items: [{ ref: { source: mockSource.ref, sessionId: 's2' }, title: `Page2-v${version}` }],
      };
    });
    mockSource.catalog.listSessions = listSessions;
    mockSource.catalog.subscribe = (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const releaseProvider = retainLocalCatalogSubscription(query, mockSource);
    const renderSessions = (enabled: boolean) => (
      <QueryClientProvider client={query}>
        <Sessions enabled={enabled} />
      </QueryClientProvider>
    );

    try {
      await act(async () => {
        tree = create(renderSessions(true));
      });
      for (let i = 0; i < 20 && sessions.items.length !== 1; i++) await act(tick);

      const pagination = sessions.fetchNextPage({ cancelRefetch: false });
      await page2Started.promise;

      // Begin collapsing the group (`enabled: false`) while page 2 is still in flight, then emit a change.
      await act(async () => tree.update(renderSessions(false)));
      version = 2;
      await act(async () => {
        for (const listener of listeners) listener('sessions');
        await new Promise((resolve) => setTimeout(resolve, 350));
      });

      // Page 2 finishes while collapsed: no eager refetch while collapsed, but cache must remain stale.
      const callsBeforeResolve = listSessions.mock.calls.length;
      await act(async () => {
        page2.resolve({
          items: [{ ref: { source: mockSource.ref, sessionId: 's2' }, title: 'Page2-v1' }],
        });
        await pagination;
        await tick();
      });
      expect(listSessions).toHaveBeenCalledTimes(callsBeforeResolve);

      // Re-expanding the group refetches fresh v2 data instead of sticking on Page1-v1.
      await act(async () => tree.update(renderSessions(true)));
      for (let i = 0; i < 40 && sessions.items[0]?.title !== 'Page1-v2'; i++) await act(tick);
      expect(sessions.items.map((item) => item.title)).toEqual(['Page1-v2', 'Page2-v2']);
    } finally {
      releaseProvider();
    }
  });

  it('keeps finite gcTime bounds on local catalog queries, with 5-minute GC for path and child queries', async () => {
    mockSource = { ...mockSource, ref: { kind: 'local' } };
    mockSource.catalog.listSessions = jest.fn(async () => ({ items: [] }));
    mockSource.catalog.listSessionChildren = jest.fn(async () => ({ items: [] }));
    mockSource.catalog.readSessionPath = jest.fn(async () => []);
    mockSource.catalog.subscribe = () => () => {};

    function LocalQueries() {
      useConversationSessions();
      useConversationSessionChildren({ source: mockSource.ref, sessionId: 'root' });
      useConversationSessionPath('root');
      return null;
    }

    await act(async () => {
      tree = create(
        <QueryClientProvider client={query}>
          <LocalQueries />
        </QueryClientProvider>,
      );
    });
    for (let i = 0; i < 20 && query.getQueryCache().getAll().length < 3; i++) await act(tick);

    const byKind = new Map(
      query
        .getQueryCache()
        .getAll()
        .map((entry) => [String(entry.queryKey[3]), entry.gcTime]),
    );
    expect(byKind.get('sessions')).toBe(30 * 60_000);
    expect(byKind.get('session-children')).toBe(5 * 60_000);
    expect(byKind.get('session-path')).toBe(5 * 60_000);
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

  it('pauses desktop 15s session polling while incremental catalog sync is active and resumes when inactive', async () => {
    jest.useFakeTimers();
    const incrementalSyncActive = createConversationState(false);
    const read = jest.fn(async () => ({ items: [] as ConversationSummary[] }));
    mockSource = {
      ...mockSource,
      catalog: { ...mockSource.catalog, listSessions: read, incrementalSyncActive },
    };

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
        incrementalSyncActive.set(true);
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30_000);
      });
      expect(read).toHaveBeenCalledTimes(1);

      await act(async () => {
        incrementalSyncActive.set(false);
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(15_000);
      });
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => tree?.unmount());
      query.clear();
      jest.useRealTimers();
    }
  });

  it('refetches desktop sessions after an in-flight pagination read settles when invalidated mid-flight', async () => {
    const listeners = new Set<(kind: 'agents' | 'sessions', agent?: AgentRef) => void>();
    const page2 = Promise.withResolvers<CatalogPage<ConversationSummary>>();
    let listCalls = 0;
    const read = jest.fn(async (_filter: unknown, cursor: unknown) => {
      listCalls += 1;
      if (listCalls === 1) {
        return {
          items: [{ ref: { source: mockSource.ref, sessionId: 's1' }, title: 'Old' }],
          next: 'c2' as CatalogPage<ConversationSummary>['next'],
        };
      }
      if (cursor === 'c2' && listCalls === 2) {
        return page2.promise;
      }
      return {
        items: [
          { ref: { source: mockSource.ref, sessionId: 's-new' }, title: 'Created while paging' },
          { ref: { source: mockSource.ref, sessionId: 's1' }, title: 'Old' },
        ],
      };
    });
    mockSource = {
      ...mockSource,
      catalog: {
        ...mockSource.catalog,
        listSessions: read,
        incrementalSyncActive: createConversationState(true),
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    };

    await act(async () => {
      tree = create(
        <QueryClientProvider client={query}>
          <Sessions />
        </QueryClientProvider>,
      );
    });
    for (let i = 0; i < 20 && sessions.items.length !== 1; i++) await act(tick);
    expect(sessions.items.map((item) => item.ref.sessionId)).toEqual(['s1']);

    // Start page 2 fetch, then emit a desktop sessions invalidation while page 2 is still in flight.
    void sessions.fetchNextPage();
    for (let i = 0; i < 20 && read.mock.calls.length < 2; i++) await act(tick);

    await act(async () => {
      for (const listener of listeners) listener('sessions');
      await new Promise((resolve) => setTimeout(resolve, 350));
    });

    // Settling page 2 (even with a stale-cursor error) triggers the deferred follow-up refetch so the new session is not lost.
    await act(async () => {
      page2.reject(new Error('stale cursor'));
      await tick();
    });
    for (let i = 0; i < 20 && sessions.items[0]?.ref.sessionId !== 's-new'; i++) await act(tick);
    expect(sessions.items.map((item) => item.ref.sessionId)).toEqual(['s-new', 's1']);
  });

  it('memoizes local preview subscriptions across unrelated re-renders and reacts to sessionActionsRevision', async () => {
    const subscribe = jest.fn(() => () => {});
    const previewSession = jest.fn(() => ({
      status: {
        getSnapshot: () => 'running' as const,
        subscribe,
      },
    }));
    const localRef = { source: { kind: 'local' as const }, sessionId: 'local-1' };
    mockSource = {
      ...mockSource,
      ref: { kind: 'local' },
      catalog: { ...mockSource.catalog, previewSession },
    };

    let latestPreview: ReturnType<typeof useConversationPreview> | undefined;
    function PreviewConsumer({
      refValue,
      tick: _tick,
    }: {
      refValue: typeof localRef;
      tick: number;
    }) {
      const current = useConversationPreview(refValue);
      useEffect(() => {
        latestPreview = current;
      });
      return null;
    }

    await act(async () => {
      tree = create(<PreviewConsumer refValue={localRef} tick={0} />);
    });
    expect(latestPreview?.status).toBe('running');
    expect(previewSession).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);

    await act(async () => {
      tree.update(<PreviewConsumer refValue={localRef} tick={1} />);
    });
    await act(async () => {
      tree.update(<PreviewConsumer refValue={localRef} tick={2} />);
    });
    expect(previewSession).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);

    await act(async () => tree.unmount());

    const sessionActionsRevision = createConversationState(0);
    let canRename = false;
    const desktopRef = {
      source: { kind: 'desktop' as const, connectionId: 'pc' },
      sessionId: 'remote-1',
    };
    const desktopPreviewSession = jest.fn(() =>
      canRename
        ? {
            rename: {
              availability: state.getSnapshot().availability,
              execute: jest.fn(async () => ({ state: 'applied' as const, value: undefined })),
            },
          }
        : {},
    );
    mockSource = {
      ...mockSource,
      ref: { kind: 'desktop', connectionId: 'pc' },
      catalog: {
        ...mockSource.catalog,
        sessionActionsRevision,
        previewSession: desktopPreviewSession,
      },
    };

    function DesktopPreviewConsumer() {
      const current = useConversationPreview(desktopRef);
      useEffect(() => {
        latestPreview = current;
      });
      return null;
    }

    await act(async () => {
      tree = create(<DesktopPreviewConsumer />);
    });
    expect(latestPreview?.rename).toBeUndefined();

    await act(async () => {
      canRename = true;
      sessionActionsRevision.set(1);
    });
    expect(latestPreview?.rename?.availability).toEqual({ state: 'enabled' });

    await act(async () => {
      state.set({ availability: { state: 'disabled', reason: 'offline' } });
    });
    expect(latestPreview?.rename?.availability).toEqual({ state: 'disabled', reason: 'offline' });
  });
});
