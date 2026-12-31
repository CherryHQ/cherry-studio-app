import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ConversationReadError } from '../../conversationState';
import type { RemoteConversationSource } from '../remoteContracts';
import { useRemoteCatalogSync } from '../useRemoteCatalogSync';

let mockSource: RemoteConversationSource;
let mockAvailability: { state: 'enabled' } | { state: 'disabled'; reason: 'offline' } = {
  state: 'enabled',
};

jest.mock('../useRemoteConversationSource', () => ({
  useRemoteConversationSource: () => mockSource,
}));

jest.mock('../../ConversationSourceBoundary', () => ({
  useConversationSourceState: () => ({ availability: mockAvailability }),
}));

function makeSyncSource(overrides: Partial<RemoteConversationSource['catalog']> = {}) {
  const syncCatalog = jest.fn();
  const listAttention = jest.fn();
  const reconcileAttentionStatuses = jest.fn();
  const notifyCatalogChanged = jest.fn();
  const setIncrementalSyncActive = jest.fn();
  const source = {
    ref: { kind: 'desktop' as const, connectionId: 'pc-1' },
    scope: 'scope-1',
    draftScope: 'draft-1',
    catalog: {
      cacheScope: 'cache-1',
      supportsAttention: () => true,
      syncCatalog,
      listAttention,
      reconcileAttentionStatuses,
      notifyCatalogChanged,
      setIncrementalSyncActive,
      ...overrides,
    },
  } as unknown as RemoteConversationSource;
  return {
    source,
    syncCatalog,
    listAttention,
    reconcileAttentionStatuses,
    notifyCatalogChanged,
    setIncrementalSyncActive,
  };
}

describe('useRemoteCatalogSync', () => {
  const initialAppState = AppState.currentState;
  let renderer: ReactTestRenderer;
  let queryClient: QueryClient;

  function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }

  function SyncHarness({ enabled, syncAttention }: { enabled: boolean; syncAttention?: boolean }) {
    useRemoteCatalogSync(enabled, syncAttention === undefined ? undefined : { syncAttention });
    return null;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    AppState.currentState = 'active';
    mockAvailability = { state: 'enabled' };
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    if (renderer) act(() => renderer.unmount());
    queryClient.clear();
    AppState.currentState = initialAppState;
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('schedules sequential polls without aborting slow in-flight requests and pauses in background', async () => {
    const firstPoll = Promise.withResolvers<{
      catalogEpoch: string;
      catalogRevision: string;
      attentionRevision: string;
      changed: boolean;
      domains: ('agents' | 'sessions' | 'attention')[];
      pendingInteractionCount: number;
      activeExecutionCount: number;
    }>();
    const harness = makeSyncSource();
    harness.syncCatalog.mockReturnValueOnce(firstPoll.promise).mockResolvedValue({
      catalogEpoch: 'e1',
      catalogRevision: '2',
      attentionRevision: '2',
      changed: true,
      domains: ['sessions'],
      pendingInteractionCount: 0,
      activeExecutionCount: 0,
    });
    mockSource = harness.source;

    act(() => {
      renderer = create(
        <Wrapper>
          <SyncHarness enabled />
        </Wrapper>,
      );
    });

    expect(harness.syncCatalog).toHaveBeenCalledTimes(1);
    const firstSignal = harness.syncCatalog.mock.calls[0]![1] as AbortSignal;

    // Even after 20s (> 8s interval), an in-flight slow request must NOT be aborted or overlapped.
    await act(async () => {
      jest.advanceTimersByTime(20_000);
    });
    expect(harness.syncCatalog).toHaveBeenCalledTimes(1);
    expect(firstSignal.aborted).toBe(false);

    // Resolving the first poll schedules the next poll 8s later.
    await act(async () => {
      firstPoll.resolve({
        catalogEpoch: 'e1',
        catalogRevision: '1',
        attentionRevision: '1',
        changed: false,
        domains: [],
        pendingInteractionCount: 0,
        activeExecutionCount: 0,
      });
      await Promise.resolve();
    });
    expect(harness.reconcileAttentionStatuses).toHaveBeenCalledWith([]);

    await act(async () => {
      jest.advanceTimersByTime(8_000);
      await Promise.resolve();
    });
    expect(harness.syncCatalog).toHaveBeenCalledTimes(2);
    expect(harness.notifyCatalogChanged).toHaveBeenCalledWith(['sessions']);

    // Going to background pauses polling; returning to active triggers an immediate sync.
    const onAppStateChange = jest.mocked(AppState.addEventListener).mock.lastCall![1];
    act(() => {
      AppState.currentState = 'background';
      onAppStateChange('background');
    });
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(harness.syncCatalog).toHaveBeenCalledTimes(2);

    await act(async () => {
      AppState.currentState = 'active';
      onAppStateChange('active');
      await Promise.resolve();
    });
    expect(harness.syncCatalog).toHaveBeenCalledTimes(3);
  });

  it('paginates attention items when attention activity appears and disables cleanly on upgrade-required', async () => {
    const harness = makeSyncSource();
    harness.syncCatalog
      .mockResolvedValueOnce({
        catalogEpoch: 'e1',
        catalogRevision: '1',
        attentionRevision: '10',
        changed: false,
        domains: [],
        pendingInteractionCount: 1,
        activeExecutionCount: 1,
      })
      .mockRejectedValueOnce(
        new ConversationReadError({ code: 'upgrade-required', retry: 'none' }),
      );

    harness.listAttention
      .mockResolvedValueOnce({
        items: [
          {
            kind: 'execution',
            sessionId: 's1',
            agentId: 'a1',
            sessionTitle: 'S1',
            updatedAt: '2026-12-28T00:00:00.000Z',
            executionId: 'e1',
            status: 'running',
          },
        ],
        next: 'cursor-2',
        catalogEpoch: 'e1',
        catalogRevision: '1',
        attentionRevision: '10',
      })
      .mockResolvedValueOnce({
        items: [
          {
            kind: 'interaction',
            sessionId: 's2',
            agentId: 'a1',
            sessionTitle: 'S2',
            updatedAt: '2026-12-28T00:00:00.000Z',
            requestedAt: '2026-12-28T00:00:00.000Z',
            interaction: {
              id: 'i1',
              revision: '1',
              executionId: 'e2',
              toolCallId: 't1',
              status: 'pending',
              summary: 'Approve',
              kind: 'decision',
              inputDigest: '0'.repeat(64),
            },
          },
        ],
        catalogEpoch: 'e1',
        catalogRevision: '1',
        attentionRevision: '10',
      });
    mockSource = harness.source;

    act(() => {
      renderer = create(
        <Wrapper>
          <SyncHarness enabled />
        </Wrapper>,
      );
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(harness.listAttention).toHaveBeenCalledTimes(2);
    expect(harness.reconcileAttentionStatuses).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ sessionId: 's1' }),
        expect.objectContaining({ sessionId: 's2' }),
      ]),
    );

    // Second poll fails with upgrade-required -> disables further polling permanently for this scope.
    await act(async () => {
      jest.advanceTimersByTime(8_000);
      await Promise.resolve();
    });
    expect(harness.syncCatalog).toHaveBeenCalledTimes(2);

    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(harness.syncCatalog).toHaveBeenCalledTimes(2);
  });

  it('retries attention reconciliation after a transient listAttention failure without dropping catalog invalidations, and deduplicates concurrent subscribers', async () => {
    const harness = makeSyncSource();
    harness.syncCatalog
      .mockResolvedValueOnce({
        catalogEpoch: 'e1',
        catalogRevision: '1',
        attentionRevision: '10',
        changed: false,
        domains: [],
        pendingInteractionCount: 1,
        activeExecutionCount: 0,
      })
      .mockResolvedValueOnce({
        catalogEpoch: 'e1',
        catalogRevision: '2',
        attentionRevision: '10',
        changed: true,
        domains: ['sessions'],
        pendingInteractionCount: 1,
        activeExecutionCount: 0,
      });
    harness.listAttention
      .mockRejectedValueOnce(new Error('transient network error'))
      .mockResolvedValueOnce({
        items: [
          {
            kind: 'execution',
            sessionId: 's1',
            agentId: 'a1',
            sessionTitle: 'S1',
            updatedAt: '2026-12-28T00:00:00.000Z',
            executionId: 'exec-1',
            status: 'running',
          },
        ],
        catalogEpoch: 'e1',
        catalogRevision: '2',
        attentionRevision: '10',
      });
    mockSource = harness.source;

    // Two concurrent subscribers on the same source must share one poll loop.
    act(() => {
      renderer = create(
        <Wrapper>
          <SyncHarness enabled />
          <SyncHarness enabled />
        </Wrapper>,
      );
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.syncCatalog).toHaveBeenCalledTimes(1);
    expect(harness.listAttention).toHaveBeenCalledTimes(1);
    expect(harness.reconcileAttentionStatuses).not.toHaveBeenCalled();

    // Next poll sees the same attentionRevision='10', notifies catalog change, and retries listAttention.
    await act(async () => {
      jest.advanceTimersByTime(8_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.syncCatalog).toHaveBeenCalledTimes(2);
    expect(harness.notifyCatalogChanged).toHaveBeenCalledWith(['sessions']);
    expect(harness.listAttention).toHaveBeenCalledTimes(2);
    expect(harness.reconcileAttentionStatuses).toHaveBeenCalledWith([
      expect.objectContaining({ sessionId: 's1' }),
    ]);

    // A Desktop restart changes catalogEpoch even when attentionRevision resets to the same value.
    harness.syncCatalog.mockResolvedValueOnce({
      catalogEpoch: 'e2',
      catalogRevision: '1',
      attentionRevision: '10',
      changed: true,
      domains: ['attention'],
      pendingInteractionCount: 1,
      activeExecutionCount: 0,
    });
    harness.listAttention.mockResolvedValueOnce({
      items: [
        {
          kind: 'execution',
          sessionId: 's2',
          agentId: 'a1',
          sessionTitle: 'S2',
          updatedAt: '2026-12-28T00:01:00.000Z',
          executionId: 'exec-2',
          status: 'running',
        },
      ],
      catalogEpoch: 'e2',
      catalogRevision: '1',
      attentionRevision: '10',
    });
    await act(async () => {
      jest.advanceTimersByTime(8_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.listAttention).toHaveBeenCalledTimes(3);
    expect(harness.reconcileAttentionStatuses).toHaveBeenLastCalledWith([
      expect.objectContaining({ sessionId: 's2' }),
    ]);
  });

  it('skips listAttention for catalog-only subscribers, updates incrementalSyncActive, and catches up when an attention consumer joins', async () => {
    const harness = makeSyncSource();
    harness.syncCatalog.mockResolvedValue({
      catalogEpoch: 'e1',
      catalogRevision: '2',
      attentionRevision: '7',
      changed: false,
      domains: [],
      pendingInteractionCount: 1,
      activeExecutionCount: 0,
    });
    harness.listAttention.mockResolvedValue({
      items: [
        {
          kind: 'execution',
          sessionId: 's1',
          agentId: 'a1',
          sessionTitle: 'S1',
          updatedAt: '2026-12-28T00:00:00.000Z',
          executionId: 'e1',
          status: 'running',
        },
      ],
      catalogEpoch: 'e1',
      catalogRevision: '2',
      attentionRevision: '7',
    });
    mockSource = harness.source;

    act(() => {
      renderer = create(
        <Wrapper>
          <SyncHarness enabled syncAttention={false} />
        </Wrapper>,
      );
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(harness.syncCatalog).toHaveBeenCalledTimes(1);
    expect(harness.setIncrementalSyncActive).toHaveBeenLastCalledWith(true);
    expect(harness.listAttention).not.toHaveBeenCalled();

    // Joining with an attention subscriber immediately reconciles attention statuses.
    act(() => {
      renderer.update(
        <Wrapper>
          <SyncHarness enabled syncAttention={false} />
          <SyncHarness enabled syncAttention />
        </Wrapper>,
      );
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(harness.listAttention).toHaveBeenCalledTimes(1);
    expect(harness.listAttention).toHaveBeenCalledWith(
      { reconcile: false },
      undefined,
      expect.any(AbortSignal),
    );
    expect(harness.reconcileAttentionStatuses).toHaveBeenCalledWith([
      expect.objectContaining({ sessionId: 's1' }),
    ]);

    act(() => {
      renderer.update(<Wrapper />);
    });
    expect(harness.setIncrementalSyncActive).toHaveBeenLastCalledWith(false);
  });

  it('restores fallback session polling on transient syncCatalog failures without flipping on listAttention-only failures', async () => {
    const harness = makeSyncSource();
    harness.syncCatalog
      .mockResolvedValueOnce({
        catalogEpoch: 'e1',
        catalogRevision: '1',
        attentionRevision: '2',
        changed: false,
        domains: [],
        pendingInteractionCount: 1,
        activeExecutionCount: 0,
      })
      .mockRejectedValueOnce(new Error('transient rpc error'))
      .mockResolvedValueOnce({
        catalogEpoch: 'e1',
        catalogRevision: '2',
        attentionRevision: '2',
        changed: true,
        domains: ['sessions'],
        pendingInteractionCount: 0,
        activeExecutionCount: 0,
      });
    harness.listAttention.mockRejectedValueOnce(new Error('attention timeout'));
    mockSource = harness.source;

    act(() => {
      renderer = create(
        <Wrapper>
          <SyncHarness enabled />
        </Wrapper>,
      );
    });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    // syncCatalog succeeded even though listAttention failed -> incremental sync stays active.
    expect(harness.setIncrementalSyncActive).toHaveBeenLastCalledWith(true);

    // Next syncCatalog fails transiently -> restore 15s fallback polling.
    await act(async () => {
      jest.advanceTimersByTime(8_000);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.setIncrementalSyncActive).toHaveBeenLastCalledWith(false);

    // Next syncCatalog recovers -> suppress fallback polling again.
    await act(async () => {
      jest.advanceTimersByTime(8_000);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(harness.setIncrementalSyncActive).toHaveBeenLastCalledWith(true);
  });

  it('does not reconcile or advance attentionRevision when listAttention exceeds the page cap', async () => {
    const harness = makeSyncSource();
    harness.syncCatalog.mockResolvedValue({
      catalogEpoch: 'e1',
      catalogRevision: '1',
      attentionRevision: '99',
      changed: false,
      domains: [],
      pendingInteractionCount: 6,
      activeExecutionCount: 0,
    });
    harness.listAttention.mockResolvedValue({
      items: [
        {
          kind: 'execution',
          sessionId: 's1',
          agentId: 'a1',
          sessionTitle: 'S1',
          updatedAt: '2026-12-28T00:00:00.000Z',
          executionId: 'e1',
          status: 'running',
        },
      ],
      next: 'more-pages',
      catalogEpoch: 'e1',
      catalogRevision: '1',
      attentionRevision: '99',
    });
    mockSource = harness.source;

    act(() => {
      renderer = create(
        <Wrapper>
          <SyncHarness enabled />
        </Wrapper>,
      );
    });

    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(harness.listAttention).toHaveBeenCalledTimes(5);
    expect(harness.reconcileAttentionStatuses).not.toHaveBeenCalled();
  });
});
