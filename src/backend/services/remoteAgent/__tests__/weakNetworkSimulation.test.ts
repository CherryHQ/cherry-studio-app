import type { AgentProjection } from '@cherrystudio/remote-protocol/agent';
import { fromByteArray } from 'base64-js';
import { AppState, type AppStateStatus } from 'react-native';

import { RemoteAgentCommandJournal } from '@/backend/data/services/RemoteAgentCommandJournal';
import type { DesktopDomainLease, DesktopLeaseState } from '@/backend/services/desktopConnections';
import type { DesktopNotification } from '@/backend/services/desktopConnections/DesktopSession';
import { RemoteFailureError } from '@/backend/services/desktopConnections/remoteErrors';
import type { RemoteSessionSnapshot } from '@/shared/contracts/remoteAgent';

import { RemoteAgentScope, type RemoteBackgroundExecution } from '../RemoteAgentScope';
import { integrity } from '../remoteContent';
import { RemoteSessionReadCache } from '../RemoteSessionReadCache';
import { createCheckpointFixture } from './_checkpointFixture';

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function createSimulatedDesktop() {
  let state: DesktopLeaseState = { status: 'ready' };
  const controller = new AbortController();
  const leaseListeners = new Set<() => void>();
  const notificationListeners = new Set<(notification: DesktopNotification) => void>();
  const journalEvents: {
    seq: string;
    kind: string;
    payload: Record<string, unknown>;
  }[] = [];
  let replayEvictedBeforeSeq = 1;
  let subscriptionSeq = 0;

  const baseProjection: AgentProjection = {
    cursor: { sessionId: 's', streamEpoch: 'epoch-1', seq: '0' },
    session: {
      sessionId: 's',
      agentId: 'agent-1',
      workspaceId: 'ws-1',
      title: 'Weak Network Session',
      updatedAt: '2026-12-05T00:00:00.000Z',
      historyRevision: '1',
      idleRevision: '1',
    },
    messages: {},
    parts: {},
    executions: {},
    interactions: {},
    tombstones: [],
  };

  let checkpointProjection: AgentProjection = structuredClone(baseProjection);
  let activeCheckpoint = createCheckpointFixture(checkpointProjection);
  const contentStore = new Map<string, Uint8Array>();
  const contentErrors = new Map<string, () => Error | undefined>();

  const request = jest.fn(async (method: string, params: any): Promise<unknown> => {
    switch (method) {
      case 'agent.sessions.subscribe': {
        const subId = `sub-${++subscriptionSeq}`;
        const cursor = params.cursor as AgentProjection['cursor'] | undefined;
        const highSeq = String(journalEvents.length);
        if (
          cursor &&
          cursor.sessionId === 's' &&
          cursor.streamEpoch === checkpointProjection.cursor.streamEpoch &&
          Number(cursor.seq) <= journalEvents.length &&
          Number(cursor.seq) + 1 >= replayEvictedBeforeSeq
        ) {
          return {
            subscriptionId: subId,
            mode: 'replay',
            fromCursor: cursor,
            highWatermark: { ...cursor, seq: highSeq },
            leaseExpiresAt: '2026-12-05T01:00:00.000Z',
          };
        }
        activeCheckpoint = createCheckpointFixture(checkpointProjection);
        return {
          subscriptionId: subId,
          mode: 'checkpoint',
          reason: cursor ? 'replay window evicted' : 'initial',
          checkpoint: activeCheckpoint.descriptor,
        };
      }
      case 'agent.checkpoints.read':
        return activeCheckpoint.page;
      case 'agent.subscriptions.activate': {
        const appliedSeq = Number(params.appliedCursor.seq);
        const pendingEvents = journalEvents.filter((event) => Number(event.seq) > appliedSeq);
        if (pendingEvents.length) {
          queueMicrotask(() => {
            for (const listener of notificationListeners) {
              listener({
                method: 'agent.events',
                params: {
                  sessionId: 's',
                  streamEpoch: checkpointProjection.cursor.streamEpoch,
                  subscriptionId: params.subscriptionId,
                  events: pendingEvents,
                },
              });
            }
          });
        }
        return { subscriptionId: params.subscriptionId, status: 'active' };
      }
      case 'agent.subscriptions.ack':
        return { acknowledged: params.cursor };
      case 'agent.subscriptions.close':
        return { closed: true };
      case 'agent.interactions.list':
        return { items: [], nextCursor: null };
      case 'agent.messages.send':
        return {
          commandId: params.commandId,
          method,
          status: 'applied',
          admittedAt: '2026-12-05T00:00:01.000Z',
          sessionId: 's',
          executionId: 'exec-1',
        };
      case 'agent.content.read': {
        const key = `${params.contentId}:${params.revision}`;
        const injected = contentErrors.get(key)?.();
        if (injected) throw injected;
        const bytes = contentStore.get(key);
        if (!bytes)
          throw new RemoteFailureError({ reason: 'NOT_FOUND', message: 'Content unavailable' });
        return {
          contentId: params.contentId,
          revision: params.revision,
          offset: '0',
          nextOffset: String(bytes.length),
          eof: true,
          sha256: integrity.sha256(bytes),
          dataBase64: fromByteArray(bytes),
        };
      }
      default:
        throw new Error(`Unexpected RPC: ${method}`);
    }
  });

  const connection = {
    agentAttachmentSelections: false,
    agentUploadsVersion: 1,
    agentUploadChecksum: 'sha256',
    request,
    close: jest.fn(),
    onNotification: (listener: (notification: DesktopNotification) => void) => {
      notificationListeners.add(listener);
      return () => notificationListeners.delete(listener);
    },
  };

  const lease: DesktopDomainLease = {
    scope: 'sim-scope',
    connectionId: 'desktop-sim',
    grantId: 'grant-1',
    signal: controller.signal,
    getSnapshot: () => state,
    subscribe: (listener) => {
      leaseListeners.add(listener);
      return () => leaseListeners.delete(listener);
    },
    ready: jest.fn(async () => connection as never),
    setBackgroundRequired: jest.fn(),
    release: jest.fn(),
  };

  const values = new Map<string, string>();
  const journal = new RemoteAgentCommandJournal({
    getString: (key) => values.get(key),
    set: (key, value) => values.set(key, String(value)),
    getAllKeys: () => [...values.keys()],
    remove: (key) => values.delete(key),
  });

  const turn = {
    setInteraction: jest.fn(),
    updateContent: jest.fn(),
    update: jest.fn(),
    awaitApproval: jest.fn(),
    finish: jest.fn(),
    retire: jest.fn(),
  };
  const startTurn = jest.fn(
    (_input: Parameters<RemoteBackgroundExecution['replies']['startTurn']>[0]) => turn,
  );
  const background: RemoteBackgroundExecution = {
    replies: {
      startTurn,
      prepareSession: jest.fn(),
      clearSession: jest.fn(),
      updateSessionTitle: jest.fn(),
    },
    keepAlive: { acquire: jest.fn(() => ({ release: jest.fn() })) },
    translate: (key) => key,
  };

  const scope = new RemoteAgentScope(
    lease,
    {
      retain: jest.fn(async () => lease),
      prewarmAgent: jest.fn(),
      revoke: jest.fn(),
      subscribeInvalidation: () => () => undefined,
    },
    journal,
    new RemoteSessionReadCache(),
    background,
  );

  return {
    scope,
    lease,
    request,
    turn,
    startTurn,
    contentStore,
    contentErrors,
    setCheckpointProjection(next: AgentProjection) {
      checkpointProjection = next;
    },
    setReplayEvictedBefore(seq: number) {
      replayEvictedBeforeSeq = seq;
    },
    pushDesktopEvent(kind: string, payload: Record<string, unknown>, deliverNow = true) {
      const seq = String(journalEvents.length + 1);
      const event = { seq, kind, payload };
      journalEvents.push(event);
      if (deliverNow && state.status === 'ready') {
        const subId = `sub-${subscriptionSeq}`;
        for (const listener of notificationListeners) {
          listener({
            method: 'agent.events',
            params: {
              sessionId: 's',
              streamEpoch: checkpointProjection.cursor.streamEpoch,
              subscriptionId: subId,
              events: [event],
            },
          });
        }
      }
      return seq;
    },
    setConnectionState(next: DesktopLeaseState) {
      state = next;
      for (const listener of leaseListeners) listener();
    },
  };
}

describe('weak-network remote sync simulations', () => {
  it('survives send without subscription teardown, mid-turn chat exit, transient drop, and cursor replay catch-up', async () => {
    const sim = createSimulatedDesktop();
    let latest: RemoteSessionSnapshot | undefined;
    const unobserve = sim.scope.observe('s', (snapshot) => {
      latest = snapshot;
    });
    await settle();
    expect(latest?.current).toBe(true);

    // 1. Send message: must keep healthy subscription alive (no close/resubscribe churn).
    await sim.scope.send(latest!.sendTarget!, 'Run analysis');
    await settle();
    expect(
      sim.request.mock.calls.filter(([method]) => method === 'agent.subscriptions.close'),
    ).toHaveLength(0);

    // 2. Desktop starts executing and streams first chunk.
    sim.pushDesktopEvent('execution.updated', {
      executionId: 'exec-1',
      status: 'running',
      messageId: 'm-1',
      durable: false,
    });
    sim.pushDesktopEvent('message.created', {
      messageId: 'm-1',
      revision: '1',
      role: 'assistant',
      status: 'pending',
      partIds: [],
    });
    sim.pushDesktopEvent('part.created', {
      messageId: 'm-1',
      afterPartId: null,
      messageBaseRevision: '1',
      messageRevision: '2',
      part: {
        partId: 'p-1',
        revision: '1',
        kind: 'text',
        state: 'streaming',
        content: { text: 'Step 1: ' },
      },
    });
    await settle();
    expect(latest?.messages[0]?.parts[0]).toMatchObject({ kind: 'text', text: 'Step 1: ' });

    // 3. User exits chat screen mid-turn: background tracking keeps observation alive.
    unobserve();
    expect(sim.scope.hasPendingExecution()).toBe(true);
    expect(sim.lease.setBackgroundRequired).toHaveBeenLastCalledWith(true);

    // 4. Transient network drop while Desktop keeps streaming tokens and requests approval.
    sim.setConnectionState({ status: 'offline', reason: 'unreachable' });
    sim.pushDesktopEvent(
      'part.append',
      {
        messageId: 'm-1',
        partId: 'p-1',
        baseRevision: '1',
        revision: '2',
        offsetUtf8: '8',
        text: 'checking files',
      },
      false,
    );
    sim.pushDesktopEvent(
      'execution.updated',
      {
        executionId: 'exec-1',
        status: 'awaiting-approval',
        messageId: 'm-1',
        durable: false,
      },
      false,
    );

    // 5. Reconnect: SessionSync passes last applied cursor (seq 3) and Desktop replies mode: 'replay'.
    const reobserve = sim.scope.observe('s', (snapshot) => {
      latest = snapshot;
    });
    sim.setConnectionState({ status: 'ready' });
    await settle();
    await settle();
    await settle();

    // Must have replayed seamlessly without a second checkpoint download!
    expect(
      sim.request.mock.calls.filter(([method]) => method === 'agent.checkpoints.read'),
    ).toHaveLength(1);
    expect(
      sim.request.mock.calls.filter(([method]) => method === 'agent.sessions.subscribe')[1]?.[1],
    ).toEqual({
      sessionId: 's',
      cursor: { sessionId: 's', streamEpoch: 'epoch-1', seq: '3' },
    });
    expect(latest?.current).toBe(true);
    expect(latest?.messages[0]?.parts[0]).toMatchObject({
      kind: 'text',
      text: 'Step 1: checking files',
    });
    expect(latest?.executions[0]).toMatchObject({ id: 'exec-1', state: 'awaiting-approval' });
    expect(sim.scope.getState().reason).toBeUndefined();

    reobserve();
    sim.scope.dispose();
    await sim.scope.drain();
  });

  it('falls back to checkpoint when replay window is evicted, retries rate-limited large parts, and heals permanent read misses on manual retry', async () => {
    const sim = createSimulatedDesktop();
    let latest: RemoteSessionSnapshot | undefined;
    sim.scope.observe('s', (snapshot) => {
      latest = snapshot;
    });
    await settle();

    // Evict replay window and update checkpoint with two large parts.
    sim.setReplayEvictedBefore(10);
    const bodyA = 'Transiently rate-limited large content';
    const bytesA = new TextEncoder().encode(bodyA);
    const bodyB = 'Initially missing large content recovered on user tap';
    const bytesB = new TextEncoder().encode(bodyB);
    sim.contentStore.set('blob-a:1', bytesA);
    sim.contentStore.set('blob-b:1', bytesB);

    let aAttempts = 0;
    sim.contentErrors.set('blob-a:1', () => {
      aAttempts++;
      return aAttempts === 1
        ? new RemoteFailureError({ reason: 'RATE_LIMITED', message: 'Slow down' })
        : undefined;
    });
    let bAvailable = false;
    sim.contentErrors.set('blob-b:1', () =>
      bAvailable ? undefined : new RemoteFailureError({ reason: 'NOT_FOUND', message: 'Not yet' }),
    );

    sim.setCheckpointProjection({
      cursor: { sessionId: 's', streamEpoch: 'epoch-2', seq: '12' },
      session: {
        sessionId: 's',
        agentId: 'agent-1',
        workspaceId: 'ws-1',
        title: 'Weak Network Session',
        updatedAt: '2026-12-05T00:05:00.000Z',
        historyRevision: '2',
        idleRevision: '2',
      },
      messages: {
        'm-2': {
          messageId: 'm-2',
          revision: '1',
          role: 'assistant',
          status: 'success',
          partIds: ['p-a', 'p-b'],
        },
      },
      parts: {
        'p-a': {
          partId: 'p-a',
          revision: '1',
          kind: 'text',
          state: 'completed',
          content: {
            ref: {
              contentId: 'blob-a',
              revision: '1',
              byteLength: String(bytesA.length),
              mediaType: 'text/plain',
              sha256: integrity.sha256(bytesA),
            },
          },
        },
        'p-b': {
          partId: 'p-b',
          revision: '1',
          kind: 'text',
          state: 'completed',
          content: {
            ref: {
              contentId: 'blob-b',
              revision: '1',
              byteLength: String(bytesB.length),
              mediaType: 'text/plain',
              sha256: integrity.sha256(bytesB),
            },
          },
        },
      },
      executions: {},
      interactions: {},
      tombstones: [],
    });

    sim.setConnectionState({ status: 'offline' });
    sim.setConnectionState({ status: 'ready' });
    // Allow 50ms retry backoff for blob-a to complete.
    await new Promise((resolve) => setTimeout(resolve, 100));
    await settle();

    // Part A auto-recovered via bounded retry; Part B explicitly surfaces complete: false + resource.
    expect(aAttempts).toBe(2);
    expect(latest?.messages[0]?.parts[0]).toMatchObject({
      kind: 'text',
      text: bodyA,
      complete: true,
    });
    const partB = latest?.messages[0]?.parts[1];
    expect(partB).toMatchObject({
      kind: 'text',
      text: '',
      complete: false,
      resource: expect.any(String),
    });

    // Manual retry via readResource heals Part B in place.
    bAvailable = true;
    if (!partB || partB.kind !== 'text' || !partB.resource) throw new Error('Expected part B');
    await expect(
      sim.scope.readResource(partB.resource, new AbortController().signal),
    ).resolves.toEqual({ kind: 'text', text: bodyB });
    await settle();
    expect(latest?.messages[0]?.parts[1]).toMatchObject({
      kind: 'text',
      text: bodyB,
      complete: true,
    });

    sim.scope.dispose();
    await sim.scope.drain();
  });

  it('recovers from onInterrupt without leaking tracking when connection stays ready across foreground resume', async () => {
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateListener = listener;
      return { remove: jest.fn() };
    });
    try {
      const sim = createSimulatedDesktop();
      const unobserve = sim.scope.observe('s', () => {});
      await settle();
      sim.pushDesktopEvent('execution.updated', {
        executionId: 'exec-bg',
        status: 'running',
        durable: false,
      });
      await settle();
      unobserve();
      expect(sim.scope.hasPendingExecution()).toBe(true);

      // Interrupt fires while socket stays open (e.g. foreground race or persistent connection).
      sim.startTurn.mock.calls[0]![0].onInterrupt?.(new Error('OS background deadline'));
      expect(sim.lease.setBackgroundRequired).toHaveBeenLastCalledWith(false);

      // Foreground returns and execution completes -> tracking ends cleanly with no leak.
      appStateListener?.('active');
      expect(sim.lease.setBackgroundRequired).toHaveBeenLastCalledWith(true);

      sim.pushDesktopEvent('execution.updated', {
        executionId: 'exec-bg',
        status: 'completed',
        durable: true,
        messageId: 'm-bg',
        history: { historyRevision: '2', messageRevision: '1' },
      });
      await settle();
      expect(sim.scope.hasPendingExecution()).toBe(false);
      expect(sim.lease.setBackgroundRequired).toHaveBeenLastCalledWith(false);

      sim.scope.dispose();
      await sim.scope.drain();
    } finally {
      spy.mockRestore();
    }
  });

  it('does not resurrect a desktop-resolved persisted approval after cursor replay reconnect', async () => {
    const sim = createSimulatedDesktop();
    let persistedInteractions: Record<string, unknown>[] = [
      {
        interactionId: 'persisted-approval-1',
        kind: 'approval',
        status: 'pending',
        revision: '1',
        executionId: 'exec-old',
        toolCallId: 'tc-1',
        toolName: 'Bash',
        summary: 'Run rm -rf build',
        input: { text: '{"command":"rm -rf build"}' },
        inputDigest: 'digest-1',
        hasForm: false,
      },
    ];
    const baseImpl = sim.request.getMockImplementation();
    sim.request.mockImplementation(async (method: string, params: Record<string, unknown>) => {
      if (method === 'agent.interactions.list') {
        return { items: persistedInteractions, nextCursor: null };
      }
      return baseImpl ? baseImpl(method, params) : undefined;
    });

    let latest: RemoteSessionSnapshot | undefined;
    const unobserve = sim.scope.observe('s', (snapshot) => {
      latest = snapshot;
    });
    try {
      await settle();
      expect(latest?.interactions).toHaveLength(1);
      expect(latest?.interactions[0]).toMatchObject({
        id: 'persisted-approval-1',
        state: 'pending',
      });

      // While phone is offline, Desktop resolves the persisted approval (history.committed bumps historyRevision).
      sim.setConnectionState({ status: 'offline' });
      persistedInteractions = [];
      sim.pushDesktopEvent(
        'history.committed',
        {
          historyRevision: '2',
          messages: [{ messageId: 'm-approval', revision: '2' }],
        },
        false,
      );
      sim.setConnectionState({ status: 'ready' });
      await settle();
      await settle();

      // Cursor replay uses the pure protocol projection baseline, so fresh agent.interactions.list clears the old approval.
      const subscribes = sim.request.mock.calls.filter(
        ([method]) => method === 'agent.sessions.subscribe',
      );
      expect(subscribes).toHaveLength(2);
      expect(subscribes[1]?.[1]).toMatchObject({ cursor: expect.any(Object) });
      expect(latest?.current).toBe(true);
      expect(latest?.interactions).toHaveLength(0);
    } finally {
      unobserve();
      sim.scope.dispose();
      await sim.scope.drain();
    }
  });
});
