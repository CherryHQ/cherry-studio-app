import type { AgentInteraction, AgentProjection } from '@cherrystudio/remote-protocol/agent';
import { fromByteArray } from 'base64-js';

import { RemoteAgentCommandJournal } from '@/backend/data/services/RemoteAgentCommandJournal';
import type { DesktopDomainLease, DesktopLeaseState } from '@/backend/services/desktopConnections';
import type { DesktopNotification } from '@/backend/services/desktopConnections/DesktopSession';
import { RemoteFailureError } from '@/backend/services/desktopConnections/remoteErrors';
import type { RemoteSessionSnapshot } from '@/shared/contracts/remoteAgent';

import { RemoteAgentScope } from '../RemoteAgentScope';
import { integrity } from '../remoteContent';
import { RemoteSessionReadCache } from '../RemoteSessionReadCache';
import { createCheckpointFixture } from './_checkpointFixture';

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('weak-network end-to-end replay simulation', () => {
  it('replays across disconnect with pure projection baseline, preserves resolved persisted interactions, and honors retryAfterMs', async () => {
    let state: DesktopLeaseState = { status: 'ready' };
    const controller = new AbortController();
    const leaseListeners = new Set<() => void>();
    const notificationListeners = new Set<(notification: DesktopNotification) => void>();
    const events: { seq: string; kind: string; payload: Record<string, unknown> }[] = [];
    let subSeq = 0;

    const text = 'Large streamed reply recovered after rate limit';
    const bytes = new TextEncoder().encode(text);
    const sha = integrity.sha256(bytes);
    let contentReads = 0;

    const pendingSummary: AgentProjection['interactions'][string] = {
      interactionId: 'approval-1',
      executionId: 'exec-1',
      toolCallId: 'tc-1',
      kind: 'decision',
      status: 'pending',
      summary: 'Run command',
      revision: '1',
      inputDigest: 'c'.repeat(64),
    };
    let persistedInteractions: AgentInteraction[] = [{ ...pendingSummary, input: { text: '{}' } }];

    const baseProjection: AgentProjection = {
      cursor: { sessionId: 's', streamEpoch: 'epoch-1', seq: '0' },
      session: {
        sessionId: 's',
        agentId: 'agent-1',
        workspaceId: 'ws-1',
        title: 'Session',
        updatedAt: '2026-12-05T00:00:00.000Z',
        historyRevision: '1',
        idleRevision: '1',
      },
      messages: {},
      parts: {},
      executions: {
        'exec-1': { executionId: 'exec-1', status: 'awaiting-approval', durable: false },
      },
      interactions: { 'approval-1': pendingSummary },
      tombstones: [],
    };
    const checkpoint = createCheckpointFixture(baseProjection);

    const request = jest.fn(async (method: string, params: any): Promise<unknown> => {
      switch (method) {
        case 'agent.sessions.subscribe': {
          const subscriptionId = `sub-${++subSeq}`;
          const cursor = params.cursor as AgentProjection['cursor'] | undefined;
          if (cursor) {
            return {
              subscriptionId,
              mode: 'replay',
              fromCursor: cursor,
              highWatermark: { ...cursor, seq: String(events.length) },
              leaseExpiresAt: '2026-12-05T01:00:00.000Z',
            };
          }
          return {
            subscriptionId,
            mode: 'checkpoint',
            reason: 'initial',
            checkpoint: checkpoint.descriptor,
          };
        }
        case 'agent.checkpoints.read':
          return checkpoint.page;
        case 'agent.subscriptions.activate': {
          const appliedSeq = Number(params.appliedCursor.seq);
          const pending = events.filter((item) => Number(item.seq) > appliedSeq);
          if (pending.length) {
            queueMicrotask(() => {
              for (const listener of notificationListeners) {
                listener({
                  method: 'agent.events',
                  params: {
                    sessionId: 's',
                    streamEpoch: 'epoch-1',
                    subscriptionId: params.subscriptionId,
                    events: pending,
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
          return { items: persistedInteractions, nextCursor: null };
        case 'agent.content.read': {
          contentReads++;
          if (contentReads === 1) {
            throw new RemoteFailureError({
              reason: 'RATE_LIMITED',
              message: 'Slow down',
              retryAfterMs: 10,
            });
          }
          return {
            contentId: params.contentId,
            revision: params.revision,
            offset: '0',
            nextOffset: String(bytes.byteLength),
            eof: true,
            sha256: sha,
            dataBase64: fromByteArray(bytes),
          };
        }
        default:
          throw new Error(`Unexpected method: ${method}`);
      }
    });

    const session = {
      request,
      close: jest.fn(),
      refresh: jest.fn(async () => undefined),
      onNotification: (listener: (notification: DesktopNotification) => void) => {
        notificationListeners.add(listener);
        return () => notificationListeners.delete(listener);
      },
    };
    const lease: DesktopDomainLease = {
      connectionId: 'pc',
      grantId: 'grant-1',
      scope: 'pc:grant-1',
      signal: controller.signal,
      getSnapshot: () => state,
      ready: async () => session as never,
      subscribe: (listener) => {
        leaseListeners.add(listener);
        return () => leaseListeners.delete(listener);
      },
      release: jest.fn(),
    };
    const setState = (next: DesktopLeaseState) => {
      state = next;
      for (const listener of leaseListeners) listener();
    };
    const kv = new Map<string, string>();
    const journal = new RemoteAgentCommandJournal({
      getString: (k: string) => kv.get(k),
      set: (k: string, v: unknown) => {
        kv.set(k, String(v));
      },
      remove: (k: string) => kv.delete(k),
      getAllKeys: () => [...kv.keys()],
    } as never);
    const scope = new RemoteAgentScope(
      lease,
      { revoke: jest.fn() } as never,
      journal,
      new RemoteSessionReadCache(),
    );
    let latest: RemoteSessionSnapshot | undefined;
    const unobserve = scope.observe('s', (snap) => {
      latest = snap;
    });
    await settle();
    await settle();
    expect(latest?.current).toBe(true);
    expect(latest?.interactions[0]?.state).toBe('pending');

    // Disconnect; while offline Desktop resolves the interaction in persisted history and appends a ref-backed part.
    setState({ status: 'offline', reason: 'unreachable' });
    await settle();
    persistedInteractions = [
      { ...pendingSummary, status: 'approved', revision: '2', input: { text: '{}' } },
    ];
    events.push(
      {
        seq: '1',
        kind: 'message.created',
        payload: {
          messageId: 'm1',
          role: 'assistant',
          status: 'success',
          revision: '1',
          partIds: [],
        },
      },
      {
        seq: '2',
        kind: 'part.created',
        payload: {
          messageId: 'm1',
          afterPartId: null,
          messageBaseRevision: '1',
          messageRevision: '2',
          part: {
            partId: 'p1',
            kind: 'text',
            state: 'completed',
            revision: '1',
            content: {
              ref: {
                contentId: 'c1',
                revision: '1',
                byteLength: String(bytes.byteLength),
                mediaType: 'text/plain',
                sha256: sha,
              },
            },
          },
        },
      },
      {
        seq: '3',
        kind: 'history.committed',
        payload: { historyRevision: '2', messages: [{ messageId: 'm1', revision: '2' }] },
      },
    );

    setState({ status: 'ready' });
    await new Promise((resolve) => setTimeout(resolve, 120));
    await settle();

    // Reconnect used replay cursor (pure projection baseline) rather than checkpoint.
    const subscribeCalls = request.mock.calls.filter(
      ([method]) => method === 'agent.sessions.subscribe',
    );
    expect(subscribeCalls[1]?.[1]).toMatchObject({ cursor: { seq: '0', streamEpoch: 'epoch-1' } });
    // Persisted resolved interaction beat stale live pending (M-B4).
    expect(latest?.interactions[0]?.state).toBe('approved');
    // Rate-limited content read retried and materialized.
    expect(contentReads).toBe(2);
    expect(latest?.messages[0]?.parts[0]).toMatchObject({ kind: 'text', text, complete: true });

    unobserve();
    scope.dispose();
    await scope.drain();
  });
});
