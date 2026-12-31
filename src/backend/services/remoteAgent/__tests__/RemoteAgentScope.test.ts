import {
  agentMethods,
  type AgentProjection,
  type InteractionForm,
} from '@cherrystudio/remote-protocol/agent';
import { fromByteArray } from 'base64-js';
import { AppState, type AppStateStatus } from 'react-native';

import { RemoteAgentCommandJournal } from '@/backend/data/services/remoteAgentCommandJournal';
import type { DesktopDomainLease, DesktopLeaseState } from '@/backend/services/desktopConnections';
import type { DesktopNotification } from '@/backend/services/desktopConnections/DesktopSession';
import {
  DesktopUnreachableError,
  RemoteFailureError,
  RemoteTransportError,
} from '@/backend/services/desktopConnections/remoteErrors';
import type {
  RemoteSessionLivePreview,
  RemoteSessionSnapshot,
} from '@/shared/contracts/remoteAgent';
import { FileEntryIdSchema } from '@/shared/data/types/file';

import { RemoteAgentActions } from '../RemoteAgentActions';
import { RemoteAgentRuntime } from '../RemoteAgentRuntime';
import { RemoteAgentScope, type RemoteBackgroundExecution } from '../RemoteAgentScope';
import * as remoteAvatarCache from '../remoteAvatarCache';
import { integrity } from '../remoteContent';
import { RemoteSessionReadCache } from '../RemoteSessionReadCache';
import * as remoteUploads from '../remoteUploads';
import { createCheckpointFixture } from './_checkpointFixture';

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
function fixture(
  cache = new RemoteSessionReadCache(),
  background?: RemoteBackgroundExecution,
  files?: remoteUploads.RemoteUploadFiles,
  onLivePreviewReleased?: (
    sessionId: string,
    preview: RemoteSessionLivePreview | undefined,
  ) => void,
) {
  let state: DesktopLeaseState = { status: 'ready' };
  const controller = new AbortController();
  const listeners = new Set<() => void>();
  const projection: AgentProjection = {
    cursor: { sessionId: 's', streamEpoch: 'epoch', seq: '0' },
    session: {
      sessionId: 's',
      agentId: 'a',
      workspaceId: 'w',
      title: 'Session',
      updatedAt: '2026-09-22T00:00:00.000Z',
      historyRevision: '1',
      idleRevision: '1',
    },
    messages: {},
    parts: {},
    interactions: {},
    executions: {},
    tombstones: [],
  };
  let checkpoint: ReturnType<typeof createCheckpointFixture>;
  const request = jest.fn(async (method: string, params: any): Promise<unknown> => {
    switch (method) {
      case 'agent.agents.list':
        return {
          items: [
            {
              agentId: 'a',
              name: 'Agent',
              emoji: '🧑🏽‍💻',
              model: { modelId: 'model', providerId: 'desktop', name: 'Current model' },
            },
          ],
          nextCursor: null,
        };
      case 'agent.sessions.subscribe':
        checkpoint = createCheckpointFixture(projection);
        return {
          subscriptionId: 'sub',
          mode: 'checkpoint',
          reason: 'initial',
          checkpoint: checkpoint.descriptor,
        };
      case 'agent.checkpoints.read':
        return checkpoint.page;
      case 'agent.subscriptions.activate':
        return { subscriptionId: 'sub', status: 'active' };
      case 'agent.interactions.list':
        return { items: [] };
      case 'agent.subscriptions.close':
        return { closed: true };
      case 'agent.subscriptions.ack':
        return { acknowledged: params.cursor };
      case 'agent.messages.send':
        return {
          commandId: params.commandId,
          method,
          status: 'accepted',
          admittedAt: '2026-09-22T00:00:00.000Z',
          sessionId: 's',
        };
      default:
        throw new Error(method);
    }
  });
  const notifications = new Set<(notification: DesktopNotification) => void>();
  const connection = {
    agentAvatarsVersion: undefined as number | undefined,
    agentMessageSummariesVersion: undefined as number | undefined,
    agentAttachmentSelections: false,
    agentUploadsVersion: 1,
    agentUploadChecksum: 'sha256',
    request,
    close: jest.fn(),
    onNotification: (listener: (notification: DesktopNotification) => void) => {
      notifications.add(listener);
      return () => notifications.delete(listener);
    },
  };
  const lease: DesktopDomainLease = {
    scope: 'pairing-scope',
    connectionId: 'pc',
    grantId: 'grant',
    signal: controller.signal,
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ready: jest.fn(async () => connection as never),
    setBackgroundRequired: jest.fn(),
    release: jest.fn(),
  };
  const values = new Map<string, string>();
  const journal = new RemoteAgentCommandJournal({
    getString: (key) => values.get(key),
    set: (key, value) => {
      values.set(key, String(value));
    },
    getAllKeys: () => [...values.keys()],
    remove: (key) => values.delete(key),
  });
  const connections = {
    retain: jest.fn(async () => lease),
    prewarmAgent: jest.fn(),
    revoke: jest.fn(),
    subscribeInvalidation: () => () => undefined,
  };
  const source = new RemoteAgentScope(
    lease,
    connections,
    journal,
    cache,
    background,
    files,
    onLivePreviewReleased,
  );
  return {
    source,
    connection,
    connections,
    request,
    projection,
    lease,
    journal,
    notify(notification: DesktopNotification) {
      for (const listener of notifications) listener(notification);
    },
    setState(next: DesktopLeaseState) {
      state = next;
      for (const listener of listeners) listener();
      if (next.status === 'retired') controller.abort();
    },
  };
}

it('enforces emoji fallback on incapable sessions, serves disk cache offline, bounds avatar RPC concurrency, and isolates optional read failures', async () => {
  const test = fixture();
  const digest = 'a'.repeat(64);
  const uri = `file:///cache/${digest}.webp`;
  const pendingReads: { digest: string; finish: () => void }[] = [];
  const peek = jest.spyOn(remoteAvatarCache, 'peekCachedRemoteAvatarUri').mockReturnValue(uri);
  const resolve = jest
    .spyOn(remoteAvatarCache, 'resolveRemoteAvatarUri')
    .mockImplementation(async (digest, fetchAvatar) => {
      const fetched = await fetchAvatar(digest);
      return fetched ? uri : undefined;
    });
  try {
    await expect(test.source.readAvatar(digest)).resolves.toBeUndefined();
    expect(test.source.peekAvatarUri(digest)).toBeUndefined();
    test.setState({ status: 'ready' });
    test.connection.agentAvatarsVersion = 2;
    await expect(test.source.readAvatar(digest)).resolves.toBeUndefined();
    expect(test.source.peekAvatarUri(digest)).toBeUndefined();
    expect(resolve).not.toHaveBeenCalled();
    expect(test.request).not.toHaveBeenCalledWith(
      'agent.avatars.read',
      expect.anything(),
      expect.anything(),
    );

    test.setState({ status: 'offline' });
    jest.mocked(test.lease.ready).mockClear();
    resolve.mockResolvedValueOnce(uri);
    jest.mocked(test.lease.ready).mockRejectedValueOnce(new DesktopUnreachableError(['offline']));
    await expect(test.source.readAvatar(digest)).resolves.toBe(uri);
    expect(test.lease.ready).not.toHaveBeenCalled();

    test.setState({ status: 'ready' });
    jest
      .mocked(test.lease.ready)
      .mockReset()
      .mockImplementation(async () => test.connection as never);
    test.connection.agentAvatarsVersion = 1;
    test.request.mockResolvedValueOnce({
      digest,
      mediaType: 'image/webp',
      dataBase64: 'YQ==',
      byteLength: 1,
    });
    await expect(test.source.readAvatar(digest)).resolves.toBe(uri);
    expect(test.source.peekAvatarUri(digest)).toBe(uri);
    expect(resolve).toHaveBeenCalledWith(digest, expect.any(Function), expect.any(AbortSignal), {
      dedupe: false,
    });
    expect(test.request).toHaveBeenCalledWith(
      'agent.avatars.read',
      { digest },
      expect.any(AbortSignal),
    );

    // Concurrent avatar reads share RemoteReadCoordinator's 4-slot budget, and cancelling
    // the last consumer dequeues queued reads before they issue an RPC.
    let activeReads = 0;
    let maxActiveReads = 0;
    const digests = Array.from({ length: 6 }, (_, index) => `${index}`.repeat(64));
    const cancelledDigest = '9'.repeat(64);
    const cancelledController = new AbortController();
    test.request.mockImplementation(async (method, params) => {
      if (method === 'agent.avatars.read') {
        activeReads++;
        maxActiveReads = Math.max(maxActiveReads, activeReads);
        const requestedDigest = (params as { digest: string }).digest;
        return new Promise((resolveRequest) => {
          pendingReads.push({
            digest: requestedDigest,
            finish: () => {
              activeReads--;
              resolveRequest({
                digest: requestedDigest,
                mediaType: 'image/webp',
                dataBase64: 'YQ==',
                byteLength: 1,
              });
            },
          });
        });
      }
      return { items: [{ agentId: 'a', name: 'Agent' }], nextCursor: null };
    });
    const batch = Promise.all(digests.map((item) => test.source.readAvatar(item)));
    const cancelled = test.source.readAvatar(cancelledDigest, cancelledController.signal);
    await settle();
    expect(maxActiveReads).toBe(4);
    expect(pendingReads).toHaveLength(4);
    cancelledController.abort();
    await expect(cancelled).resolves.toBeUndefined();
    while (pendingReads.length) {
      pendingReads.shift()!.finish();
      await settle();
    }
    await expect(batch).resolves.toEqual(digests.map(() => uri));
    expect(maxActiveReads).toBe(4);
    expect(test.request).not.toHaveBeenCalledWith(
      'agent.avatars.read',
      { digest: cancelledDigest },
      expect.anything(),
    );

    // Reconnecting from a v1 desktop to an offline state keeps cache, then a non-v1 reconnect
    // withholds cached URIs until capability is confirmed.
    test.setState({ status: 'offline' });
    expect(test.source.peekAvatarUri(digest)).toBe(uri);
    test.setState({ status: 'ready' });
    test.connection.agentAvatarsVersion = undefined;
    expect(test.source.peekAvatarUri(digest)).toBeUndefined();
    await expect(test.source.readAvatar(digest)).resolves.toBeUndefined();
    expect(test.source.peekAvatarUri(digest)).toBeUndefined();

    test.setState({ status: 'ready' });
    test.connection.agentAvatarsVersion = 1;
    test.request.mockRejectedValueOnce(
      new RemoteFailureError({ reason: 'UPGRADE_REQUIRED', message: 'Avatar unavailable' }),
    );
    await expect(test.source.readAvatar(digest)).resolves.toBeUndefined();
    expect(test.source.getState()).toEqual({ status: 'ready' });
    await expect(test.source.listAgents(undefined, test.lease.signal)).resolves.toMatchObject({
      items: [{ id: 'a' }],
    });
  } finally {
    test.source.dispose();
    while (pendingReads.length) pendingReads.shift()!.finish();
    peek.mockRestore();
    resolve.mockRestore();
    await test.source.drain();
  }
});

it('lists bound and reported task conversations directly in the ordinary session catalog', async () => {
  const test = fixture();
  const session = test.projection.session;
  const original = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.list') {
      return {
        items: [{ ...session, sessionId: 'task-bound' }, session],
        nextCursor: 'next',
      };
    }
    return original(method, params);
  });
  const page = await test.source.listSessions(undefined, undefined, new AbortController().signal);
  expect(page.items.map((item) => item.id)).toEqual(['task-bound', 's']);
  expect(page.next).toBe('next');
  expect(test.request).not.toHaveBeenCalledWith(
    'agent.tasks.list',
    expect.anything(),
    expect.anything(),
  );
  test.source.dispose();
  await test.source.drain();
});

it('keeps linked conversations available when the desktop lacks run history', async () => {
  const { source, request, lease, projection } = fixture();
  try {
    request.mockRejectedValueOnce(
      new RemoteFailureError({ reason: 'UPGRADE_REQUIRED', message: 'Run history unavailable' }),
    );
    await expect(source.tasks.listRuns('task', undefined, lease.signal)).rejects.toMatchObject({
      code: 'UPGRADE_REQUIRED',
      method: 'agent.tasks.runs.list',
    });
    expect(source.getState().reason).toBeUndefined();
    request.mockResolvedValueOnce({ items: [projection.session], nextCursor: null });
    await expect(source.tasks.listSessions('task', undefined, lease.signal)).resolves.toMatchObject(
      {
        items: [{ id: 's' }],
      },
    );
  } finally {
    source.dispose();
    await source.drain();
  }
});

it('extracts the scheduled-task name without report prose for historyIndex turn previews', async () => {
  const test = fixture();
  const original = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.messages.list') {
      return {
        items: [
          {
            messageId: 'm-report',
            revision: '1',
            role: 'user',
            status: 'success',
            partIds: ['p-report'],
          },
        ],
        nextCursor: null,
        userTurnCount: 1,
      };
    }
    if (method === 'agent.parts.list') {
      return {
        items: [
          {
            partId: 'p-report',
            revision: '1',
            kind: 'data',
            name: 'data-scheduled-run-report',
            content: {
              text: JSON.stringify({
                data: {
                  taskId: 'task-1',
                  taskName: 'Morning brief',
                  runId: 'run-1',
                  firedAt: '2026-12-17T08:00:00.000Z',
                  report: 'Private agent-only report body',
                },
              }),
            },
          },
        ],
        nextCursor: null,
      };
    }
    return original(method, params);
  });
  const index = await test.source.historyIndex(
    's',
    '1',
    undefined,
    new AbortController().signal,
    true,
  );
  expect(index.items).toEqual([
    {
      id: 'm-report',
      role: 'user',
      scheduledTask: { name: 'Morning brief' },
    },
  ]);
  test.source.dispose();
  await test.source.drain();
});

it.each([{ agentAttachmentSelections: false }, { agentUploadsVersion: 0 }])(
  'disables attachments after reconnect loses capability %j',
  async (unsupported) => {
    const test = fixture();
    test.connection.agentAttachmentSelections = true;
    const signal = new AbortController().signal;
    await test.source.listAgents(undefined, signal);
    expect(test.source.getState().attachments).toBe(true);

    test.setState({ status: 'suspended' });
    Object.assign(test.connection, unsupported);
    test.setState({ status: 'ready' });
    await test.source.listAgents(undefined, signal);
    expect(test.source.getState().attachments).toBe(false);
    expect(test.source.getState().preupload).toBe(test.connection.agentAttachmentSelections);

    Object.assign(test.connection, {
      agentAttachmentSelections: true,
      agentUploadsVersion: 1,
      agentUploadChecksum: 'sha256',
    });
    await test.source.listAgents(undefined, signal);
    expect(test.source.getState().attachments).toBe(true);
    test.source.dispose();
    await test.source.drain();
  },
);

it('does not notify capability subscribers when only the checksum mode changes', async () => {
  const test = fixture();
  Object.assign(test.connection, {
    agentAttachmentSelections: true,
    agentUploadChecksum: undefined,
  });
  const states: ReturnType<typeof test.source.getState>[] = [];
  const unsubscribe = test.source.subscribeState(() => states.push(test.source.getState()));
  const signal = new AbortController().signal;
  await test.source.listAgents(undefined, signal);
  const initial = test.source.getState();
  expect(initial).toMatchObject({ attachments: true, preupload: true });
  await test.source.listAgents(undefined, signal);
  expect(test.source.getState()).toBe(initial);
  expect(states).toEqual([initial]);

  test.connection.agentUploadChecksum = 'sha256';
  await test.source.listAgents(undefined, signal);
  expect(test.source.getState()).toBe(initial);
  expect(states).toEqual([initial]);

  test.connection.agentAttachmentSelections = false;
  await test.source.listAgents(undefined, signal);
  expect(test.source.getState()).toMatchObject({ attachments: false, preupload: false });
  expect(states).toHaveLength(2);
  unsubscribe();
  test.source.dispose();
  await test.source.drain();
});

it('keeps attachments available after reconnecting to a desktop without source checksums', async () => {
  const test = fixture();
  test.connection.agentAttachmentSelections = true;
  const signal = new AbortController().signal;
  await test.source.listAgents(undefined, signal);
  expect(test.source.getState().attachments).toBe(true);
  test.setState({ status: 'suspended' });
  Object.assign(test.connection, { agentUploadChecksum: undefined });
  test.setState({ status: 'ready' });
  await test.source.listAgents(undefined, signal);
  expect(test.source.getState()).toMatchObject({ attachments: true, preupload: true });
  test.source.dispose();
  await test.source.drain();
});

it('observes through its lease, suppresses stale command targets, and never owns socket close', async () => {
  const test = fixture();
  let snapshot: RemoteSessionSnapshot | undefined;
  const unobserve = test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  expect(snapshot?.current).toBe(true);
  const target = snapshot!.sendTarget!;
  test.setState({ status: 'suspended' });
  expect(snapshot?.current).toBe(false);
  expect(() => test.source.send(target, 'hello')).toThrow('CONFLICT');
  await settle();
  expect(test.request.mock.calls.some(([method]) => method === 'agent.executions.cancel')).toBe(
    false,
  );
  unobserve();
  test.source.dispose();
  await test.source.drain();
  expect(test.lease.release).toHaveBeenCalledTimes(1);
});

function backgroundFixture(
  onLivePreviewReleased?: (
    sessionId: string,
    preview: RemoteSessionLivePreview | undefined,
  ) => void,
) {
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
  const test = fixture(new RemoteSessionReadCache(), background, undefined, onLivePreviewReleased);
  return { ...test, turn, startTurn, background };
}

it('keeps live preview reads and subscriptions passive while projecting known observations', async () => {
  const test = fixture();
  const previews = jest.fn(() => test.source.getLiveSessionPreview('s'));
  const unsubscribe = test.source.subscribeLiveSession('s', previews);
  expect(test.source.getLiveSessionPreview('s')).toBeUndefined();
  expect(test.lease.ready).not.toHaveBeenCalled();
  expect(test.request).not.toHaveBeenCalled();
  test.setState({ status: 'offline' });
  expect(previews).toHaveBeenCalled();
  expect(test.source.getLiveSessionPreview('s')).toBeUndefined();
  test.setState({ status: 'ready' });
  expect(test.lease.ready).not.toHaveBeenCalled();

  test.projection.messages.m = {
    messageId: 'm',
    revision: '1',
    role: 'assistant',
    status: 'pending',
    partIds: ['tool3'],
  };
  test.projection.parts.tool3 = {
    partId: 'tool3',
    revision: '1',
    kind: 'tool-input',
    state: 'completed',
    toolName: 'tool3',
    toolCallId: 'tool3',
    content: { text: '{}' },
  };
  test.projection.executions.e = { executionId: 'e', status: 'awaiting-approval', durable: false };
  test.projection.interactions.i = {
    interactionId: 'i',
    executionId: 'e',
    toolCallId: 'tool3',
    revision: '1',
    status: 'pending',
    summary: 'Approve access',
    inputDigest: '0'.repeat(64),
  };
  const stop = test.source.observe('s', () => undefined);
  await settle();
  const first = test.source.getLiveSessionPreview('s');
  const second = test.source.getLiveSessionPreview('s');
  expect(first).toBe(second);
  expect(previews).toHaveLastReturnedWith({
    connectionStatus: 'ready',
    current: true,
    sessionTitle: 'Session',
    executionState: 'awaiting-approval',
    pendingInteraction: { id: 'i', title: 'Approve access', kind: 'decision' },
  });
  test.setState({ status: 'suspended' });
  const suspended = test.source.getLiveSessionPreview('s');
  expect(suspended).not.toBe(first);
  expect(test.source.getLiveSessionPreview('s')).toBe(suspended);
  expect(previews).toHaveLastReturnedWith(
    expect.objectContaining({ connectionStatus: 'suspended', current: false }),
  );
  unsubscribe();
  previews.mockClear();
  test.setState({ status: 'offline' });
  expect(previews).not.toHaveBeenCalled();
  stop();
  test.source.dispose();
  await test.source.drain();
});

it('starts tracking a titled handoff with no remote conversation screen', async () => {
  const test = fixture();
  test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.get') return { session: test.projection.session };
    if (method === 'agent.sessions.create' || method === 'agent.messages.send')
      return {
        commandId: params.commandId,
        method,
        status: 'applied',
        sessionId: 's',
        admittedAt: '2026-09-22T00:00:00.000Z',
      };
    return request(method, params);
  });
  const previews = jest.fn(() => test.source.getLiveSessionPreview('s'));
  const unsubscribe = test.source.subscribeLiveSession('s', previews);
  const operation = await test.source.start({
    draftId: 'handoff',
    agentId: 'a',
    title: 'Desktop task',
    workspaceId: 'w',
    text: 'Work',
  });
  expect(operation).toMatchObject({ status: 'applied', sessionId: 's', title: 'Desktop task' });
  expect(previews.mock.results.map(({ value }) => value)).toContainEqual(
    expect.objectContaining({ sessionTitle: 'Desktop task' }),
  );
  await settle();
  expect(test.request).toHaveBeenCalledWith(
    'agent.sessions.subscribe',
    expect.objectContaining({ sessionId: 's' }),
    expect.any(AbortSignal),
  );
  expect(test.source.getLiveSessionPreview('s')).toMatchObject({
    current: true,
    executionState: 'running',
  });
  unsubscribe();
  test.source.dispose();
  await test.source.drain();
});

it('retains an active desktop execution after its screen leaves and releases demand on a terminal checkpoint', async () => {
  const onLivePreviewReleased = jest.fn();
  const test = backgroundFixture(onLivePreviewReleased);
  test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
  const unobserve = test.source.observe('s', () => {});
  await settle();
  expect(test.startTurn).toHaveBeenCalledWith(
    expect.objectContaining({ connectionId: 'pc', sessionId: 's' }),
  );
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(true);
  unobserve();
  await settle();
  expect(test.source.hasPendingExecution()).toBe(true);
  expect(test.request.mock.calls.some(([method]) => method === 'agent.subscriptions.close')).toBe(
    false,
  );
  test.projection.executions.e = {
    executionId: 'e',
    status: 'completed',
    durable: true,
    messageId: 'm',
    history: { historyRevision: '1', messageRevision: '1' },
  };
  test.setState({ status: 'ready' });
  await settle();
  expect(test.turn.finish).toHaveBeenCalledWith('completed');
  expect(test.source.hasPendingExecution()).toBe(false);
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(false);
  expect(onLivePreviewReleased).toHaveBeenCalledWith(
    's',
    expect.objectContaining({ executionState: 'completed' }),
  );
  expect(test.source.getLiveSessionPreview('s')).toBeUndefined();
  test.source.dispose();
  await test.source.drain();
});

function holdSubscription(
  test: ReturnType<typeof fixture>,
  heldMethod: 'agent.sessions.subscribe' | 'agent.subscriptions.close',
) {
  const held = Promise.withResolvers<void>();
  const conflicts = jest.fn();
  const request = test.request.getMockImplementation()!;
  let subscribed = false;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.subscribe') {
      if (subscribed) {
        conflicts();
        throw new RemoteFailureError({ reason: 'CONFLICT', message: 'Subscription already open' });
      }
      subscribed = true;
    }
    if (method === heldMethod) await held.promise;
    if (method === 'agent.subscriptions.close') subscribed = false;
    return request(method, params);
  });
  return { release: held.resolve, conflicts };
}

it('waits for the previous desktop subscription to close after conflicting send', async () => {
  const test = fixture();
  const hold = holdSubscription(test, 'agent.subscriptions.close');
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.messages.send') {
      throw new RemoteFailureError({ reason: 'CONFLICT', message: 'Session changed' });
    }
    if (method === 'agent.sessions.get') return { session: test.projection.session };
    return request(method, params);
  });
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  try {
    await settle();
    await test.source.send(snapshot!.sendTarget!, 'Work');
    await settle();
    expect(
      test.request.mock.calls.filter(([method]) => method === 'agent.subscriptions.close'),
    ).toHaveLength(1);
    expect(snapshot?.sendTarget).toBeUndefined();
    hold.release();
    await settle();
    expect(hold.conflicts).not.toHaveBeenCalled();
    expect(snapshot?.current).toBe(true);
    expect(
      test.request.mock.calls.filter(([method]) => method === 'agent.subscriptions.activate'),
    ).toHaveLength(2);
  } finally {
    hold.release();
    test.source.dispose();
    await test.source.drain();
  }
});

it('keeps a healthy live subscription open after an accepted send without rebuilding checkpoint', async () => {
  const test = fixture();
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.messages.send') {
      const receipt = (await request(method, params)) as object;
      return { ...receipt, status: 'applied', executionId: 'e-live' };
    }
    return request(method, params);
  });
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  try {
    await settle();
    await test.source.send(snapshot!.sendTarget!, 'Work');
    await settle();
    expect(
      test.request.mock.calls.filter(([method]) => method === 'agent.subscriptions.close'),
    ).toHaveLength(0);
    expect(
      test.request.mock.calls.filter(([method]) => method === 'agent.sessions.subscribe'),
    ).toHaveLength(1);
    expect(
      test.request.mock.calls.filter(([method]) => method === 'agent.subscriptions.activate'),
    ).toHaveLength(1);
    expect(snapshot?.current).toBe(true);
    expect(snapshot?.sendTarget).toBeUndefined();
    test.notify({
      method: 'agent.events',
      params: {
        sessionId: 's',
        streamEpoch: 'epoch',
        subscriptionId: 'sub',
        events: [
          {
            seq: '1',
            kind: 'execution.updated',
            payload: { executionId: 'e-live', status: 'running', durable: false },
          },
        ],
      },
    });
    await settle();
    expect(snapshot?.executions).toEqual([
      expect.objectContaining({ id: 'e-live', state: 'running' }),
    ]);
  } finally {
    test.source.dispose();
    await test.source.drain();
  }
});

it('waits for an abandoned subscribe reply and close before observing the same session again', async () => {
  const test = fixture();
  const hold = holdSubscription(test, 'agent.sessions.subscribe');
  const unobserve = test.source.observe('s', () => {});
  try {
    await settle();
    unobserve();
    const publish = jest.fn();
    test.source.observe('s', publish);
    await settle();
    hold.release();
    await settle();
    expect(hold.conflicts).not.toHaveBeenCalled();
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ current: true }));
  } finally {
    hold.release();
    test.source.dispose();
    await test.source.drain();
  }
});

it('reopens a runtime scope on the same desktop connection while its prior subscription closes', async () => {
  const test = fixture();
  const hold = holdSubscription(test, 'agent.subscriptions.close');
  const runtime = new RemoteAgentRuntime();
  runtime.configure({ connections: test.connections, journal: test.journal });
  await runtime._doInit();
  try {
    const signal = new AbortController().signal;
    const first = await runtime.open('pc', signal);
    first.observe('s', () => {});
    await settle();
    first.dispose();
    const second = await runtime.open('pc', signal);
    const publish = jest.fn();
    second.observe('s', publish);
    await settle();
    hold.release();
    await settle();
    expect(test.connections.retain).toHaveBeenCalledTimes(2);
    expect(hold.conflicts).not.toHaveBeenCalled();
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ current: true }));
  } finally {
    hold.release();
    test.source.dispose();
    await runtime._doStop();
    await runtime._doDestroy();
  }
});

it.each(['UPGRADE_REQUIRED', 'FORBIDDEN', 'GRANT_REVOKED'] as const)(
  'ignores a late %s subscribe rejection after scope disposal',
  async (reason) => {
    const test = fixture();
    const subscribe = Promise.withResolvers<never>();
    test.request.mockImplementationOnce(() => subscribe.promise);
    const notify = jest.fn();
    test.source.subscribeState(notify);
    test.source.observe('s', () => {});
    await settle();
    test.source.dispose();
    subscribe.reject(new RemoteFailureError({ reason, message: 'Desktop rejected subscribe' }));
    await test.source.drain();
    expect(test.source.getState().reason).toBeUndefined();
    expect(notify).not.toHaveBeenCalled();
    expect(test.connections.revoke).not.toHaveBeenCalled();
  },
);

it.each(['agent.sessions.subscribe', 'agent.subscriptions.close'] as const)(
  'stops the real remote runtime when %s never returns on an open desktop connection',
  async (method) => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    const test = fixture();
    const hold = holdSubscription(test, method);
    const runtime = new RemoteAgentRuntime();
    runtime.configure({ connections: test.connections, journal: test.journal });
    await runtime._doInit();
    const stopped = jest.fn();
    let stop: Promise<void> | undefined;
    try {
      const source = await runtime.open('pc', new AbortController().signal);
      source.observe('s', () => {});
      await settle();
      stop = runtime._doStop().then(stopped);
      await jest.advanceTimersByTimeAsync(4500);
      expect(test.request.mock.calls.some(([name]) => name === method)).toBe(true);
      expect(stopped).toHaveBeenCalledTimes(1);
      expect(test.connection.close).toHaveBeenCalledTimes(1);
    } finally {
      hold.release();
      await stop;
      test.source.dispose();
      await runtime._doDestroy();
      jest.useRealTimers();
    }
  },
);

it.each(['UPGRADE_REQUIRED', 'FORBIDDEN', 'GRANT_REVOKED'] as const)(
  'ends background tracking when a checkpoint reset close returns %s',
  async (reason) => {
    const test = backgroundFixture();
    test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
    const unobserve = test.source.observe('s', () => {});
    await settle();
    unobserve();
    expect(test.source.hasPendingExecution()).toBe(true);
    const request = test.request.getMockImplementation()!;
    test.request.mockImplementation(async (method, params) => {
      if (method === 'agent.subscriptions.close')
        throw new RemoteFailureError({ reason, message: 'Desktop rejected close' });
      return request(method, params);
    });
    try {
      test.notify({
        method: 'agent.subscriptions.resetRequired',
        params: { subscriptionId: 'sub', reason: 'RESET_REQUIRED' },
      });
      await settle();
      if (reason === 'UPGRADE_REQUIRED') {
        expect(test.source.getState().reason).toBe('upgrade-required');
      } else {
        expect(test.connections.revoke).toHaveBeenCalledWith('pc', 'agent', 'grant');
      }
      expect(test.source.hasPendingExecution()).toBe(false);
    } finally {
      test.source.dispose();
      await test.source.drain();
    }
  },
);

it('revocation of phone protection does not cancel or resubmit the desktop execution', async () => {
  const test = backgroundFixture();
  test.projection.executions.e = { executionId: 'e', status: 'awaiting-approval', durable: false };
  test.source.observe('s', () => {});
  await settle();
  expect(test.turn.updateContent).toHaveBeenCalledWith(
    expect.objectContaining({ phase: 'awaiting-approval' }),
  );
  test.startTurn.mock.calls[0]![0].onInterrupt?.(new Error('Service stopped'));
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(false);
  expect(
    test.request.mock.calls.some(([method]) =>
      ['agent.messages.send', 'agent.executions.cancel'].includes(method),
    ),
  ).toBe(false);
  expect(test.turn.retire).toHaveBeenCalledTimes(1);
  expect(test.turn.finish).not.toHaveBeenCalled();
  test.source.dispose();
  await test.source.drain();
});

it('settles a rejected send as failed instead of repeating the previous turn outcome', async () => {
  const test = backgroundFixture();
  test.projection.executions.e = {
    executionId: 'e',
    status: 'completed',
    durable: true,
    messageId: 'm',
    history: { historyRevision: '1', messageRevision: '1' },
  };
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.messages.send')
      throw new RemoteFailureError({ reason: 'INTERNAL', message: 'Rejected' });
    return request(method, params);
  });
  const command = await test.source.send(snapshot!.sendTarget!, 'hello');
  expect(command.status).toBe('rejected');
  expect(test.turn.finish).toHaveBeenCalledWith('failed');
  expect(test.source.hasPendingExecution()).toBe(false);
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(false);
  test.source.dispose();
  await test.source.drain();
});

it('keeps a failed handoff settled and follows the execution named by a follow-up receipt', async () => {
  const test = backgroundFixture();
  const first = {
    executionId: 'first',
    status: 'failed',
    durable: true,
    messageId: 'first-message',
    history: { historyRevision: '1', messageRevision: '1' },
    failure: {
      message: 'No model configured',
      retryable: false,
      failure: { version: 1, reasonCode: 'model_not_found', source: { layer: 'host' } },
    },
  } as const satisfies AgentProjection['executions'][string];
  const second = {
    executionId: 'second',
    status: 'completed',
    durable: true,
    messageId: 'second-message',
    history: { historyRevision: '2', messageRevision: '1' },
  } as const;
  test.projection.executions.first = first;
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.get') return { session: test.projection.session };
    if (method === 'agent.sessions.create' || method === 'agent.messages.send')
      return {
        commandId: params.commandId,
        method,
        status: 'applied',
        sessionId: 's',
        admittedAt: '2026-09-22T00:00:00.000Z',
        ...(method === 'agent.messages.send'
          ? { executionId: params.text === 'original' ? first.executionId : second.executionId }
          : {}),
      };
    return request(method, params);
  });
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  const input = {
    dispatch: true,
    draftId: 'handoff',
    agentId: 'a',
    title: 'Desktop task',
    workspaceId: 'w',
    text: 'original',
  } as const;
  const start = await test.source.start(input);
  await settle();
  expect(test.turn.finish.mock.calls).toEqual([['failed']]);

  await expect(test.source.start(input)).resolves.toMatchObject({
    id: start.id,
    executionId: first.executionId,
  });
  await settle();
  expect(test.turn.finish.mock.calls).toEqual([['failed']]);

  await test.source.send(snapshot!.sendTarget!, 'follow-up');
  await settle();
  expect(test.turn.finish.mock.calls).toEqual([['failed']]);
  expect(test.source.getLiveSessionPreview('s')?.executionState).toBe('running');

  test.projection.executions = { second, first };
  test.projection.session.historyRevision = '2';
  test.setState({ status: 'ready' });
  await settle();
  expect(test.turn.finish.mock.calls).toEqual([['failed'], ['completed']]);
  expect(test.source.getLiveSessionPreview('s')?.executionState).toBe('completed');
  expect(
    test.request.mock.calls
      .filter(([method]) => method === 'agent.messages.send')
      .map(([, params]) => params.text),
  ).toEqual(['original', 'follow-up']);
  test.source.dispose();
  await test.source.drain();
});

it('recovers a status read without reporting that the running reply failed', async () => {
  const test = backgroundFixture();
  test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.checkpoints.read')
      throw new RemoteFailureError({ reason: 'NOT_FOUND', message: 'Checkpoint expired' });
    return request(method, params);
  });
  try {
    test.setState({ status: 'ready' });
    await settle();
    expect(snapshot?.current).toBe(false);
    expect(test.turn.finish).not.toHaveBeenCalled();
    expect(test.turn.retire).not.toHaveBeenCalled();
    expect(test.source.hasPendingExecution()).toBe(true);

    test.request.mockImplementation(request);
    test.projection.executions.e = {
      executionId: 'e',
      status: 'completed',
      durable: true,
      messageId: 'm',
      history: { historyRevision: '1', messageRevision: '1' },
    };
    test.setState({ status: 'ready' });
    await settle();
    expect(test.startTurn).toHaveBeenCalledTimes(1);
    expect(test.turn.finish.mock.calls).toEqual([['completed']]);
    expect(test.source.hasPendingExecution()).toBe(false);
  } finally {
    test.source.dispose();
    await test.source.drain();
  }
});

it('retires background demand when the desktop no longer exposes the session', async () => {
  const test = backgroundFixture();
  test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
  const unobserve = test.source.observe('s', () => {});
  await settle();
  unobserve();
  await settle();
  expect(test.source.hasPendingExecution()).toBe(true);
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.subscribe')
      throw new RemoteFailureError({ reason: 'NOT_FOUND', message: 'Session deleted' });
    return request(method, params);
  });
  test.setState({ status: 'ready' });
  await settle();
  await settle();
  expect(test.turn.finish).not.toHaveBeenCalled();
  expect(test.turn.retire).toHaveBeenCalledTimes(1);
  expect(test.source.hasPendingExecution()).toBe(false);
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(false);
  test.source.dispose();
  await test.source.drain();
});

it('releases phone protection when background demand is suspended and resumes when ready', async () => {
  const test = backgroundFixture();
  test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
  const unobserve = test.source.observe('s', () => {});
  await settle();
  unobserve();
  await settle();
  test.setState({ status: 'suspended' });
  expect(test.turn.retire).toHaveBeenCalledTimes(1);
  expect(test.turn.finish).not.toHaveBeenCalled();
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(false);
  expect(
    test.request.mock.calls.some(([method]) =>
      ['agent.messages.send', 'agent.executions.cancel'].includes(method),
    ),
  ).toBe(false);
  test.setState({ status: 'ready' });
  await settle();
  await settle();
  expect(test.startTurn).toHaveBeenCalledTimes(2);
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(true);
  test.source.dispose();
  await test.source.drain();
});

it('leaves no card when the desktop finishes while suspended protection was retired', async () => {
  const test = backgroundFixture();
  test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
  const unobserve = test.source.observe('s', () => {});
  await settle();
  unobserve();
  await settle();
  test.setState({ status: 'suspended' });
  expect(test.turn.retire).toHaveBeenCalledTimes(1);
  test.projection.executions.e = {
    executionId: 'e',
    status: 'completed',
    durable: true,
    messageId: 'm',
    history: { historyRevision: '1', messageRevision: '1' },
  };
  test.setState({ status: 'ready' });
  await settle();
  await settle();
  expect(test.startTurn).toHaveBeenCalledTimes(1);
  expect(test.turn.finish).not.toHaveBeenCalled();
  expect(test.source.hasPendingExecution()).toBe(false);
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(false);
  test.source.dispose();
  await test.source.drain();
  expect(test.turn.finish).not.toHaveBeenCalled();
});

it('hands a recovered first send to execution observation before releasing command protection', async () => {
  const test = backgroundFixture();
  const methods = new Map<string, string>();
  let confirmed = false;
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.get') return { session: test.projection.session } as never;
    if (method === 'agent.sessions.create' || method === 'agent.messages.send') {
      methods.set(params.commandId, method);
      return {
        commandId: params.commandId,
        method,
        status: method === 'agent.sessions.create' ? 'applied' : 'accepted',
        admittedAt: '2026-09-22T00:00:00.000Z',
        sessionId: 's',
      } as never;
    }
    if (method === 'agent.commands.get')
      return {
        commandId: params.commandId,
        method: methods.get(params.commandId),
        status: confirmed ? 'applied' : 'accepted',
        admittedAt: '2026-09-22T00:00:00.000Z',
        sessionId: 's',
      } as never;
    return request(method, params);
  });
  const start = await test.source.start({
    draftId: 'draft',
    agentId: 'a',
    workspace: { kind: 'system' },
    text: 'hello',
  });
  expect(start.status).toBe('pending');
  expect(test.source.getLiveSessionPreview('s')).toMatchObject({
    current: false,
    executionState: 'pending-confirm',
  });
  confirmed = true;
  test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
  test.setState({ status: 'ready' });
  await settle();
  await settle();
  expect(test.startTurn).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's' }));
  expect(test.source.hasPendingExecution()).toBe(true);
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(true);
  expect(
    test.request.mock.calls.filter(([method]) => method === 'agent.messages.send'),
  ).toHaveLength(1);
  test.source.dispose();
  await test.source.drain();
});

it('resumes observation when a persisted uncertain send is confirmed after a source restart', async () => {
  const test = backgroundFixture();
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const command = await test.source.send(snapshot!.sendTarget!, 'hello');
  expect(command.status).toBe('pending');
  test.source.dispose();
  await test.source.drain();
  test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.commands.get')
      return {
        commandId: params.commandId,
        method: 'agent.messages.send',
        status: 'applied',
        admittedAt: '2026-09-22T00:00:00.000Z',
        sessionId: 's',
      } as never;
    return request(method, params);
  });
  const restored = new RemoteAgentScope(
    test.lease,
    {
      retain: jest.fn(),
      prewarmAgent: jest.fn(),
      revoke: jest.fn(),
      subscribeInvalidation: () => () => undefined,
    },
    test.journal,
    new RemoteSessionReadCache(),
    test.background,
  );
  await settle();
  await settle();
  expect(restored.hasPendingExecution()).toBe(true);
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(true);
  expect(
    test.request.mock.calls.filter(([method]) => method === 'agent.messages.send'),
  ).toHaveLength(1);
  restored.dispose();
  await restored.drain();
});

it('publishes live events without rewriting an unchanged session into the history preview', async () => {
  const test = fixture();
  const published: RemoteSessionSnapshot[] = [];
  test.source.observe('s', (value) => published.push(value));
  await settle();
  const reads = jest.fn();
  test.source.subscribeReads('s', reads);
  test.notify({
    method: 'agent.events',
    params: {
      sessionId: 's',
      streamEpoch: 'epoch',
      subscriptionId: 'sub',
      events: [
        {
          seq: '1',
          kind: 'message.created',
          payload: {
            messageId: 'm',
            revision: '1',
            role: 'assistant',
            status: 'pending',
            partIds: [],
          },
        },
      ],
    },
  });
  await settle();
  expect(published.at(-1)).toMatchObject({ current: true, messages: [{ id: 'm' }] });
  expect(reads).not.toHaveBeenCalled();
  test.source.dispose();
  await test.source.drain();
});

it('replaces disconnected state with a fresh desktop checkpoint before re-enabling actions', async () => {
  const test = fixture();
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const previousTarget = snapshot!.sendTarget!;
  test.setState({ status: 'offline' });
  expect(snapshot?.current).toBe(false);
  test.projection.session = {
    ...test.projection.session,
    title: 'Changed on PC',
    idleRevision: '2',
  };
  test.projection.cursor = { ...test.projection.cursor, seq: '7' };
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.checkpoints.read') await wait;
    return request(method, params);
  });
  test.setState({ status: 'ready' });
  await settle();
  expect(snapshot?.current).toBe(false);
  expect(() => test.source.send(previousTarget, 'hello')).toThrow('CONFLICT');
  release();
  await settle();
  expect(snapshot).toMatchObject({ current: true, session: { title: 'Changed on PC' } });
  expect(snapshot!.sendTarget).not.toBe(previousTarget);
  expect(() => test.source.send(previousTarget, 'hello')).toThrow('CONFLICT');
  expect(
    test.request.mock.calls
      .filter(([method]) => method === 'agent.sessions.subscribe')
      .map(([, params]) => params),
  ).toEqual([
    { sessionId: 's' },
    { sessionId: 's', cursor: { sessionId: 's', streamEpoch: 'epoch', seq: '0' } },
  ]);
  test.source.dispose();
  await test.source.drain();
});

it('resubscribes after the desktop rejects a send for a stale idle revision', async () => {
  const test = fixture();
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const staleTarget = snapshot!.sendTarget!;
  // The desktop renamed the session without publishing session.updated.
  test.projection.session = {
    ...test.projection.session,
    title: 'Renamed on PC',
    idleRevision: '2',
  };
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) =>
    method === 'agent.messages.send' && params.expectedIdleRevision !== '2'
      ? {
          commandId: params.commandId,
          method,
          status: 'rejected',
          admittedAt: '2026-09-22T00:00:00.000Z',
          sessionId: 's',
          error: { reason: 'CONFLICT', message: 'Session is not idle at the expected revision' },
        }
      : request(method, params),
  );
  const rejected = await test.source.send(staleTarget, 'hello');
  expect(rejected).toMatchObject({ status: 'rejected', error: 'CONFLICT' });
  expect(snapshot?.current).toBe(false);
  expect(snapshot?.sendTarget).toBeUndefined();
  await settle();
  expect(snapshot).toMatchObject({ current: true, session: { title: 'Renamed on PC' } });
  expect(
    test.request.mock.calls.filter(([method]) => method === 'agent.sessions.subscribe'),
  ).toHaveLength(2);
  await expect(test.source.send(snapshot!.sendTarget!, 'hello')).resolves.toMatchObject({
    status: 'pending',
  });
  test.source.dispose();
  await test.source.drain();
});

it('resyncs from storage when the desktop checkpoint still carries a stale idle revision', async () => {
  const test = fixture();
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  // The desktop renamed the session in storage, but its checkpoint cache still serves the old summary.
  const stored = {
    ...test.projection.session,
    title: 'Renamed on PC',
    updatedAt: '2026-09-22T00:00:05.000Z',
    historyRevision: '5',
    idleRevision: '5',
  };
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) =>
    method === 'agent.sessions.get'
      ? ({ session: stored } as never)
      : method === 'agent.messages.send' && params.expectedIdleRevision !== '5'
        ? ({
            commandId: params.commandId,
            method,
            status: 'rejected',
            admittedAt: '2026-09-22T00:00:00.000Z',
            sessionId: 's',
            error: { reason: 'CONFLICT', message: 'Session is not idle at the expected revision' },
          } as never)
        : request(method, params),
  );
  await test.source.send(snapshot!.sendTarget!, 'hello');
  expect(snapshot?.current).toBe(false);
  expect(snapshot?.sendTarget).toBeUndefined();
  await settle();
  expect(snapshot).toMatchObject({
    current: true,
    session: { title: 'Renamed on PC', historyVersion: '1' },
  });
  expect(JSON.parse(snapshot!.sendTarget!).params.expectedIdleRevision).toBe('5');
  expect(
    test.request.mock.calls.filter(([method]) => method === 'agent.sessions.subscribe'),
  ).toHaveLength(2);
  test.source.dispose();
  await test.source.drain();
});

it('does not admit another send while the original command receipt is still uncertain', async () => {
  const test = fixture();
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const target = snapshot!.sendTarget!;
  const sent = await test.source.send(target, 'hello');
  expect(sent.status).toBe('pending');
  expect(() => test.source.send(target, 'again')).toThrow('CONFLICT');
  expect(
    test.request.mock.calls.filter(([method]) => method === 'agent.messages.send'),
  ).toHaveLength(1);
  test.source.dispose();
  await test.source.drain();
});

it('retires an old scope without committing a late observation or reusing its exposed query scope', async () => {
  const first = fixture();
  const second = fixture();
  expect(first.source.scope).not.toBe(second.source.scope);
  const published: RemoteSessionSnapshot[] = [];
  first.source.observe('s', (value) => published.push(value));
  first.setState({ status: 'retired', reason: 'replaced' });
  await settle();
  expect(published.every((value) => !value.current)).toBe(true);
  expect(first.request).not.toHaveBeenCalled();
  first.source.dispose();
  second.source.dispose();
  await Promise.all([first.source.drain(), second.source.drain()]);
});

it('keeps inline tool payloads out of frontend references and rejects another scope reading them', async () => {
  const first = fixture();
  const other = fixture();
  first.projection.messages.m = {
    messageId: 'm',
    revision: '1',
    role: 'assistant',
    status: 'pending',
    partIds: ['input'],
  };
  first.projection.parts.input = {
    partId: 'input',
    revision: '1',
    kind: 'tool-input',
    toolName: 'read',
    toolCallId: 'call',
    content: { text: '{"secret":"private-input"}' },
    state: 'completed',
  };
  let snapshot: RemoteSessionSnapshot | undefined;
  first.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const tool = snapshot!.messages[0].parts[0];
  if (tool.kind !== 'tool') throw new Error('Expected tool summary');
  expect(tool.input).not.toContain('private-input');
  await expect(
    first.source.readResource(tool.input!, new AbortController().signal),
  ).resolves.toEqual({ kind: 'text', text: '{"secret":"private-input"}' });
  await expect(
    other.source.readResource(tool.input!, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'RESOURCE_UNAVAILABLE' });
  first.source.dispose();
  other.source.dispose();
  await Promise.all([first.source.drain(), other.source.drain()]);
});

it('reads the complete Codex approval arguments separately from its summary', async () => {
  const test = fixture();
  const input = { id: 'exec-1', command: 'git status --short', cwd: '/workspace' };
  const text = JSON.stringify(input);
  const interaction = {
    interactionId: 'approval',
    executionId: 'e',
    toolCallId: input.id,
    revision: '1',
    status: 'pending' as const,
    kind: 'decision' as const,
    summary: 'Codex: Command {"id":"exec-1", …',
    inputDigest: integrity.sha256(new TextEncoder().encode(text)),
  };
  test.projection.interactions.approval = interaction;
  test.projection.executions.e = { executionId: 'e', status: 'awaiting-approval', durable: false };
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.interactions.get')
      return { interaction: { ...interaction, input: { text } } };
    return request(method, params);
  });
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const approval = snapshot!.interactions[0];
  await expect(
    test.source.readResource(approval.input, new AbortController().signal),
  ).resolves.toEqual({ kind: 'json', value: input });
  test.source.dispose();
  await test.source.drain();
});

it.each(['inline', 'content-ref'] as const)(
  'reads a %s form before checking the legacy input hash and submits its bound action',
  async (storage) => {
    const test = backgroundFixture();
    const form: InteractionForm = {
      version: 1,
      formType: 'config-preview',
      title: 'Choose settings',
      blocks: [{ kind: 'text', text: storage === 'inline' ? '配置' : '配置'.repeat(12_000) }],
      actions: [
        {
          id: 'allow-session',
          label: 'Allow for this session',
          tone: 'primary',
          submitMode: 'always',
        },
      ],
    };
    const input = { text: '{"configPreview":"legacy preview"}' };
    const bytes = new TextEncoder().encode(JSON.stringify(form));
    const ref = {
      contentId: 'form-content',
      revision: '3',
      byteLength: String(bytes.length),
      mediaType: 'application/json',
      sha256: integrity.sha256(bytes),
    };
    const interaction = {
      interactionId: 'config-preview',
      executionId: 'e',
      toolCallId: 'call',
      revision: '1',
      status: 'pending' as const,
      summary: 'Configure',
      kind: 'decision' as const,
      toolName: 'desktop_configure',
      hasForm: true,
      inputDigest: integrity.sha256(new TextEncoder().encode('configPreview affects the digest')),
    };
    test.projection.interactions[interaction.interactionId] = interaction;
    test.projection.executions.e = {
      executionId: 'e',
      status: 'awaiting-approval',
      durable: false,
    };
    const request = test.request.getMockImplementation()!;
    let corrupt = storage === 'content-ref';
    test.request.mockImplementation(async (method, params) => {
      if (method === 'agent.interactions.get') {
        return {
          interaction: { ...interaction, input, form: storage === 'inline' ? form : { ref } },
        };
      }
      if (method === 'agent.content.read') {
        const offset = Number(params.offset);
        const chunk = bytes.slice(offset, offset + Math.min(params.maxBytes, 12_001));
        const nextOffset = offset + chunk.length;
        if (corrupt && offset === 0) chunk[0] ^= 1;
        return {
          contentId: ref.contentId,
          revision: ref.revision,
          offset: params.offset,
          nextOffset: String(nextOffset),
          dataBase64: fromByteArray(chunk),
          eof: nextOffset === bytes.length,
          sha256: ref.sha256,
        };
      }
      if (method === 'agent.interactions.respond') {
        return {
          commandId: params.commandId,
          method,
          status: 'applied',
          admittedAt: '2026-09-22T00:00:00.000Z',
        };
      }
      return request(method, params);
    });
    let snapshot: RemoteSessionSnapshot | undefined;
    test.source.observe('s', (value) => {
      snapshot = value;
    });
    await settle();
    const approval = snapshot!.interactions[0];
    expect(approval).toMatchObject({ toolName: interaction.toolName, hasForm: true });
    expect(test.turn.setInteraction).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'approval' }),
    );

    const read = () => test.source.readResource(approval.input, new AbortController().signal);
    if (storage === 'content-ref') {
      await expect(read()).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' });
      corrupt = false;
    }
    await expect(read()).resolves.toEqual({ kind: 'interaction-form', form });
    const reads = test.request.mock.calls.filter(([method]) => method === 'agent.content.read');
    if (storage === 'inline') expect(reads).toHaveLength(0);
    else {
      expect(reads.length).toBeGreaterThan(2);
      expect(reads[1]?.[1]).toMatchObject({
        contentId: ref.contentId,
        revision: ref.revision,
        offset: '12001',
      });
    }
    const response = {
      kind: 'submit' as const,
      actionId: form.actions[0].id,
      values: { reason: '只用于这次会话', choice: { selected: ['config'], text: 'keep defaults' } },
    };
    await expect(test.source.respond(approval.respondTarget!, response)).resolves.toMatchObject({
      status: 'applied',
    });
    expect(test.request).toHaveBeenCalledWith(
      'agent.interactions.respond',
      expect.objectContaining({
        expectedExecutionId: 'e',
        expectedRevision: '1',
        inputDigest: interaction.inputDigest,
        response,
      }),
      expect.anything(),
    );
    interaction.revision = '2';
    await expect(read()).rejects.toMatchObject({ code: 'REVISION_EXPIRED' });
    test.source.dispose();
    await test.source.drain();
  },
);

it.each([
  ['form', '{'],
  ['form', 'null'],
  ['question', '{'],
  ['question', 'null'],
  ['question', '{"questions":{}}'],
] as const)('rejects invalid %s JSON as a protocol error (%s)', async (kind, text) => {
  const test = backgroundFixture();
  const bytes = new TextEncoder().encode(text);
  const ref = {
    contentId: 'form-content',
    revision: '1',
    byteLength: String(bytes.length),
    mediaType: 'application/json',
    sha256: integrity.sha256(bytes),
  };
  const interaction = {
    interactionId: 'interaction',
    executionId: 'e',
    toolCallId: 'call',
    revision: '1',
    status: 'pending' as const,
    kind: kind === 'form' ? ('decision' as const) : ('question' as const),
    summary: 'Choose',
    hasForm: kind === 'form',
    inputDigest: ref.sha256,
  };
  test.projection.interactions.interaction = interaction;
  test.projection.executions.e = { executionId: 'e', status: 'awaiting-approval', durable: false };
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.interactions.get')
      return {
        interaction: {
          ...interaction,
          input: { text },
          form: kind === 'form' ? { ref } : undefined,
        },
      };
    if (method === 'agent.content.read')
      return {
        ...ref,
        offset: '0',
        nextOffset: ref.byteLength,
        dataBase64: fromByteArray(bytes),
        eof: true,
      };
    return request(method, params);
  });
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  try {
    await settle();
    await expect(
      test.source.readResource(snapshot!.interactions[0].input, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' });
  } finally {
    test.source.dispose();
    await test.source.drain();
  }
});

it.each(['{', 'null', '[]', '{"filename":42}'])(
  'rejects invalid file metadata as a protocol error (%s)',
  async (text) => {
    const test = fixture();
    test.projection.messages.m = {
      messageId: 'm',
      revision: '1',
      role: 'assistant',
      status: 'success',
      partIds: ['p'],
    };
    test.projection.parts.p = {
      partId: 'p',
      revision: '1',
      kind: 'data',
      name: 'file',
      state: 'completed',
      content: { text },
    };
    let snapshot: RemoteSessionSnapshot | undefined;
    test.source.observe('s', (value) => {
      snapshot = value;
    });
    try {
      await settle();
      const part = snapshot!.messages[0].parts[0];
      if (part.kind !== 'file') throw new Error('Expected a file part');
      await expect(
        test.source.readResource(part.resource, new AbortController().signal),
      ).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' });
    } finally {
      test.source.dispose();
      await test.source.drain();
    }
  },
);

it('materializes a question only from its bound input revision and preserves the response target', async () => {
  const test = backgroundFixture();
  const input = {
    questions: [
      { question: '目录？', options: [{ label: 'src' }, { label: 'docs' }], multiSelect: true },
    ],
  };
  const text = JSON.stringify(input);
  const interaction = {
    interactionId: 'question',
    executionId: 'e',
    toolCallId: 'call',
    revision: '1',
    status: 'pending' as const,
    kind: 'question' as const,
    summary: 'Choose',
    inputDigest: integrity.sha256(new TextEncoder().encode(text)),
  };
  test.projection.interactions.question = interaction;
  test.projection.executions.e = { executionId: 'e', status: 'awaiting-approval', durable: false };
  const request = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.interactions.get')
      return { interaction: { ...interaction, input: { text } } } as never;
    if (method === 'agent.interactions.respond')
      return {
        commandId: params.commandId,
        method,
        status: 'applied',
        admittedAt: '2026-09-22T00:00:00.000Z',
      } as never;
    return request(method, params);
  });
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const question = snapshot!.interactions[0];
  expect(question.kind).toBe('question');
  expect(test.turn.updateContent).toHaveBeenCalledWith(
    expect.objectContaining({
      phase: 'awaiting-answer',
      attentionId: 'question',
      detail: 'chat.question.waiting',
    }),
  );
  expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(true);
  await expect(
    test.source.readResource(question.input, new AbortController().signal),
  ).resolves.toEqual({
    kind: 'question',
    questions: [
      {
        question: '目录？',
        options: input.questions[0].options,
        header: undefined,
        multiple: true,
      },
    ],
  });
  await test.source.respond(question.respondTarget!, {
    kind: 'answer',
    answers: { '目录？': 'src, docs' },
  });
  const body = test.request.mock.calls.find(
    ([method]) => method === 'agent.interactions.respond',
  )![1];
  expect(body).toMatchObject({
    expectedExecutionId: 'e',
    expectedRevision: '1',
    inputDigest: interaction.inputDigest,
    response: { kind: 'answer', answers: { '目录？': 'src, docs' } },
  });
  interaction.revision = '2';
  await expect(
    test.source.readResource(question.input, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'REVISION_EXPIRED' });
  test.source.dispose();
  await test.source.drain();
});

test('catalog preserves the desktop emoji without creating a session observation', async () => {
  const f = fixture();
  expect(await f.source.listAgents(undefined, new AbortController().signal)).toEqual({
    items: [
      {
        id: 'a',
        name: 'Agent',
        emoji: '🧑🏽‍💻',
        model: { modelId: 'model', providerId: 'desktop', name: 'Current model' },
      },
    ],
    next: undefined,
  });
  expect(f.request.mock.calls.some(([method]) => method === 'agent.sessions.subscribe')).toBe(
    false,
  );
  f.source.dispose();
  await f.source.drain();
});

it('negotiates history summaries from the current connection after each reconnect', async () => {
  const test = fixture();
  test.request.mockResolvedValue({ items: [], nextCursor: null });
  const signal = new AbortController().signal;
  for (const version of [undefined, 1, undefined]) {
    test.setState({ status: 'suspended' });
    test.connection.agentMessageSummariesVersion = version;
    test.setState({ status: 'ready' });
    await test.source.history('s', '1', undefined, signal);
    const [method, params] = test.request.mock.calls.at(-1)!;
    expect(method).toBe('agent.messages.list');
    expect(params).toEqual({
      sessionId: 's',
      historyRevision: '1',
      cursor: undefined,
      ...(version === 1 ? { partsMode: 'paged' } : {}),
    });
  }
  test.source.dispose();
  await test.source.drain();
});

it('hydrates every page of a message summary and reuses its revision-bound parts', async () => {
  const test = fixture();
  test.connection.agentMessageSummariesVersion = 1;
  const parts = Array.from({ length: 130 }, (_, index) => ({
    partId: `p${index}`,
    revision: '1',
    kind: 'text',
    state: 'completed',
    content: { text: `Part ${index}` },
  }));
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.get') return { session: test.projection.session };
    if (method === 'agent.messages.list')
      return {
        items: [
          {
            messageId: 'm',
            revision: '9',
            role: 'assistant',
            status: 'success',
            partsMode: 'paged',
            usage: { totalTokens: 42 },
          },
        ],
        nextCursor: 'older',
      };
    if (method === 'agent.parts.list') {
      expect(params).toMatchObject({ sessionId: 's', messageId: 'm', messageRevision: '9' });
      const offset = Number(params.cursor ?? 0);
      return {
        items: parts.slice(offset, offset + 50),
        nextCursor: offset + 50 < parts.length ? String(offset + 50) : null,
      };
    }
    throw new Error(method);
  });
  const signal = new AbortController().signal;
  await test.source.readSession('s', signal);
  const history = await test.source.history('s', '1', undefined, signal);
  expect(history.next).toBe('older');
  expect(history.items[0]).toMatchObject({ id: 'm', usage: { totalTokens: 42 } });
  expect(history.items[0].parts).toEqual(
    parts.map((part) => ({
      id: part.partId,
      kind: 'text',
      text: part.content.text,
      state: 'completed',
      complete: true,
    })),
  );
  expect(test.source.peekSession('s')?.history?.complete).toBe(true);
  await test.source.history('s', '1', undefined, signal);
  expect(test.request.mock.calls.filter(([method]) => method === 'agent.parts.list')).toHaveLength(
    3,
  );
  test.source.dispose();
  await test.source.drain();
});

it.each(['revision', 'cursor'] as const)(
  'does not cache incomplete summary parts after a %s failure',
  async (failure) => {
    const test = fixture();
    test.connection.agentMessageSummariesVersion = 1;
    test.request.mockImplementation(async (method, params) => {
      if (method === 'agent.messages.list')
        return {
          items: [
            {
              messageId: 'm',
              revision: '1',
              role: 'assistant',
              status: 'success',
              partsMode: 'paged',
            },
          ],
        };
      if (method === 'agent.parts.list') {
        if (params.cursor && failure === 'revision')
          throw new RemoteFailureError({ reason: 'REVISION_EXPIRED', message: 'Changed' });
        return {
          items: [
            {
              partId: 'p',
              revision: '1',
              kind: 'text',
              state: 'completed',
              content: { text: 'Incomplete' },
            },
          ],
          nextCursor: 'repeat',
        };
      }
      throw new Error(method);
    });
    const signal = new AbortController().signal;
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(test.source.history('s', '1', undefined, signal)).rejects.toMatchObject({
        code: failure === 'revision' ? 'REVISION_EXPIRED' : 'PROTOCOL_ERROR',
      });
    }
    expect(
      test.request.mock.calls.filter(
        ([method, params]) => method === 'agent.parts.list' && params.cursor === undefined,
      ),
    ).toHaveLength(2);
    test.source.dispose();
    await test.source.drain();
  },
);

it('returns cached history across scope disposal, rebinds resources and revalidates metadata without rereading parts', async () => {
  const cache = new RemoteSessionReadCache();
  const first = fixture(cache);
  const install = (test: ReturnType<typeof fixture>, tokens: number) => {
    const original = test.request.getMockImplementation()!;
    test.request.mockImplementation(async (method, params) => {
      if (method === 'agent.sessions.get') return { session: test.projection.session } as never;
      if (method === 'agent.messages.list')
        return {
          items: [
            {
              messageId: 'm',
              revision: '1',
              role: 'assistant',
              status: 'success',
              partIds: ['p'],
              usage: { totalTokens: tokens },
            },
          ],
        } as never;
      if (method === 'agent.parts.list')
        return {
          items: [
            {
              partId: 'p',
              revision: '1',
              kind: 'tool-input',
              toolName: 'read',
              toolCallId: 'call',
              content: { text: '{"path":"src"}' },
              state: 'completed',
            },
          ],
        } as never;
      return original(method, params);
    });
  };
  const signal = new AbortController().signal;
  install(first, 12);
  await first.source.readSession('s', signal);
  const old = await first.source.history('s', '1', undefined, signal);
  first.source.dispose();
  await first.source.drain();
  const second = fixture(cache);
  install(second, 25);
  const preview = second.source.peekSession('s')!;
  expect(second.request).not.toHaveBeenCalled();
  expect(preview.history?.items[0].usage?.totalTokens).toBe(12);
  const oldPart = old.items[0].parts[0];
  const newPart = preview.history!.items[0].parts[0];
  if (oldPart.kind !== 'tool' || newPart.kind !== 'tool') throw new Error('Expected tools');
  expect(newPart.input).not.toBe(oldPart.input);
  await expect(second.source.readResource(oldPart.input!, signal)).rejects.toMatchObject({
    code: 'RESOURCE_UNAVAILABLE',
  });
  await expect(second.source.readResource(newPart.input!, signal)).resolves.toMatchObject({
    text: '{"path":"src"}',
  });
  const fresh = await second.source.history('s', '1', undefined, signal);
  expect(fresh.items[0].usage?.totalTokens).toBe(25);
  expect(second.request.mock.calls.map(([method]) => method)).toEqual(['agent.messages.list']);
  second.source.dispose();
  await second.source.drain();
});

it('shares verified bodies across message revisions, publishes cold rows progressively, and replaces deleted membership', async () => {
  const cache = new RemoteSessionReadCache();
  const test = fixture(cache);
  const signal = new AbortController().signal;
  const text = 'body';
  const ref = {
    contentId: 'body',
    revision: '1',
    byteLength: '4',
    sha256: integrity.sha256(new TextEncoder().encode(text)),
    mediaType: 'text/plain',
  };
  let revision = '1';
  let ids = ['new', 'slow'];
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.get') return { session: test.projection.session } as never;
    if (method === 'agent.messages.list')
      return {
        items: ids.map((id) => ({
          messageId: id,
          revision,
          role: 'assistant',
          status: 'success',
          partIds: [id],
        })),
      } as never;
    if (method === 'agent.parts.list') {
      if (params.messageId === 'slow' && revision === '1') await wait;
      return {
        items: [
          {
            partId: params.messageId,
            revision,
            kind: 'text',
            state: 'completed',
            content: { ref },
          },
        ],
      } as never;
    }
    if (method === 'agent.content.read')
      return { ...ref, offset: '0', nextOffset: '4', eof: true, dataBase64: 'Ym9keQ==' } as never;
    throw new Error(method);
  });
  await test.source.readSession('s', signal);
  const history = test.source.history('s', revision, undefined, signal);
  await settle();
  expect(test.source.peekSession('s')?.history).toMatchObject({
    complete: false,
    items: [{ id: 'new' }],
  });
  release();
  await history;
  expect(test.source.peekSession('s')?.history?.complete).toBe(true);
  revision = '2';
  ids = ['new'];
  await test.source.history('s', revision, undefined, signal);
  expect(test.source.peekSession('s')?.history?.items.map((item) => item.id)).toEqual(['new']);
  expect(
    test.request.mock.calls.filter(([method]) => method === 'agent.content.read'),
  ).toHaveLength(1);
  test.source.dispose();
  await test.source.drain();
});

it('removes a missing session preview instead of retaining it as normal offline history', async () => {
  const cache = new RemoteSessionReadCache();
  const test = fixture(cache);
  const entry = cache.entry('pc', test.lease.scope, test.lease.grantId, 's');
  cache.put(entry, 0, 'session', test.projection.session);
  expect(test.source.peekSession('s')).toBeDefined();
  test.request.mockRejectedValue(
    new RemoteFailureError({ reason: 'NOT_FOUND', message: 'Session deleted' }),
  );
  await expect(test.source.readSession('s', new AbortController().signal)).rejects.toMatchObject({
    code: 'NOT_FOUND',
  });
  expect(test.source.peekSession('s')).toBeUndefined();
  cache.put(entry, 0, 'session', test.projection.session);
  expect(test.source.peekSession('s')).toBeUndefined();
  test.source.dispose();
  await test.source.drain();
});

it.each([
  {
    details: { kind: 'ITEM_TOO_LARGE', itemBytes: 70_000, budgetBytes: 62_279, retryable: false },
    retryable: false,
  },
  { details: undefined, retryable: true },
])('preserves resource-exhaustion retryability: %j', async ({ details, retryable }) => {
  const test = fixture();
  test.request.mockRejectedValue(
    new RemoteFailureError({
      reason: 'RESOURCE_EXHAUSTED',
      message: 'Page item exceeds response byte budget',
      details,
    }),
  );
  await expect(
    test.source.history('s', '1', undefined, new AbortController().signal),
  ).rejects.toMatchObject({
    code: 'RESOURCE_EXHAUSTED',
    retryable,
  });
  test.source.dispose();
  await test.source.drain();
});

it('keeps a command whose reply was lost in transit uncertain rather than failed', async () => {
  const test = fixture();
  let snapshot: RemoteSessionSnapshot | undefined;
  const unobserve = test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const target = snapshot!.sendTarget!;
  test.request.mockImplementationOnce(async () => {
    throw new RemoteTransportError('timeout', 'Request timeout');
  });
  const sent = await test.source.send(target, 'hello');
  expect(sent.status).toBe('pending');
  expect(sent.error).toBeUndefined();
  test.request.mockRejectedValueOnce(new RemoteTransportError('closed', 'Connection closed'));
  await expect(test.source.readSession('s', new AbortController().signal)).rejects.toMatchObject({
    code: 'CONNECTION_LOST',
    retryable: true,
  });
  unobserve();
  test.source.dispose();
  await test.source.drain();
});

it.each([undefined, 'sha256'] as const)(
  'sends uploaded file references with desktop checksum capability %s',
  async (checksumAlgorithm) => {
    const test = fixture(undefined, undefined, {
      resolve: jest.fn(),
      prepareUploadSource: jest.fn(),
      hashFile: jest.fn(),
    });
    const write = jest.fn(async () => ({
      ok: true,
      requestId: 'ack',
      uploadId: 'uploaded-file',
      writerEpoch: '1',
      committedOffset: '3',
    }));
    Object.assign(test.connection, {
      agentUploadChecksum: checksumAlgorithm,
      sendUploadChunk: write,
    });
    let snapshot: RemoteSessionSnapshot | undefined;
    const unobserve = test.source.observe('s', (value) => {
      snapshot = value;
    });
    await settle();
    const chunk = {
      uploadId: 'uploaded-file',
      writerEpoch: '1',
      offset: '0',
      bytes: new Uint8Array([1, 2, 3]),
    };
    const upload = jest
      .spyOn(remoteUploads, 'uploadAttachments')
      .mockImplementationOnce(
        async (_attachments, _files, _request, signal, _progress, _saved, _save, getTransport) => {
          const transport = await getTransport(signal);
          expect(transport.checksumAlgorithm).toBe(checksumAlgorithm);
          await transport.write(chunk, signal);
          return [{ uploadId: chunk.uploadId }];
        },
      );
    try {
      const sent = await test.source.send(snapshot!.sendTarget!, '', [
        {
          fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
          name: 'report.pdf',
          mediaType: 'application/pdf',
        },
      ]);
      expect(write).toHaveBeenCalledWith(chunk, expect.any(AbortSignal));
      expect(
        test.request.mock.calls.filter(([method]) => method === 'agent.messages.send'),
      ).toEqual([
        [
          'agent.messages.send',
          expect.objectContaining({
            commandId: sent.id,
            attachments: [{ uploadId: chunk.uploadId }],
          }),
          expect.any(AbortSignal),
        ],
      ]);
    } finally {
      upload.mockRestore();
      unobserve();
      test.source.dispose();
      await test.source.drain();
    }
  },
);

it.each(['offline', 'suspended'] as const)(
  'keeps an upload recoverable when the lease becomes %s between requests',
  async (status) => {
    const test = fixture(undefined, undefined, {
      resolve: jest.fn(),
      prepareUploadSource: jest.fn(),
      hashFile: jest.fn(),
    });
    let snapshot: RemoteSessionSnapshot | undefined;
    const unobserve = test.source.observe('s', (value) => {
      snapshot = value;
    });
    await settle();
    const attachment = {
      fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
      name: 'report.pdf',
      mediaType: 'application/pdf',
    };
    const saved = {
      fileEntryId: attachment.fileEntryId,
      sourceFileEntryId: attachment.fileEntryId,
      metadata: {
        uploadId: 'durable-id',
        filename: 'report.pdf',
        mediaType: 'application/pdf',
        byteLength: 100,
      },
    };
    const upload = jest
      .spyOn(remoteUploads, 'uploadAttachments')
      .mockImplementationOnce(
        async (_attachments, _files, request, signal, progress, _saved, save) => {
          save([saved]);
          progress(50, 100);
          test.setState({ status });
          jest
            .mocked(test.lease.ready)
            .mockRejectedValueOnce(new DesktopUnreachableError([status]));
          await request('agent.uploads.get', { uploadId: saved.metadata.uploadId }, signal);
          throw new Error('Offline request must fail');
        },
      )
      .mockImplementationOnce(
        async (_attachments, _files, _request, _signal, _progress, stored) => {
          expect(stored).toEqual([saved]);
          return [{ uploadId: saved.metadata.uploadId }];
        },
      );
    try {
      const action = await test.source.send(snapshot!.sendTarget!, '', [attachment]);
      expect(action.status).toBe('pending');
      expect(test.source.getState().upload).toMatchObject({ id: action.id, sent: 50, total: 100 });
      const original = test.request.getMockImplementation()!;
      test.request.mockImplementation(async (method, params) => {
        if (method === 'agent.commands.get')
          throw new RemoteFailureError({ reason: 'NOT_FOUND', message: 'No receipt' });
        return original(method, params);
      });
      test.setState({ status: 'ready' });
      await settle();
      await settle();
      const sends = test.request.mock.calls.filter(([method]) => method === 'agent.messages.send');
      expect(sends.map(([, body]) => body)).toEqual([
        expect.objectContaining({
          commandId: action.id,
          attachments: [{ uploadId: 'durable-id' }],
        }),
      ]);
      expect(test.source.getState().upload).toBeUndefined();
    } finally {
      upload.mockRestore();
      unobserve();
      test.source.dispose();
      await test.source.drain();
    }
  },
);

it('persists upload cancellation synchronously while remote cleanup is still pending', async () => {
  const test = fixture(undefined, undefined, {
    resolve: jest.fn(),
    prepareUploadSource: jest.fn(),
    hashFile: jest.fn(),
  });
  let snapshot: RemoteSessionSnapshot | undefined;
  const unobserve = test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  let started!: () => void;
  const uploading = new Promise<void>((resolve) => {
    started = resolve;
  });
  let finishCleanup!: () => void;
  const original = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.uploads.cancel') {
      await new Promise<void>((resolve) => {
        finishCleanup = resolve;
      });
      return { cancelled: true };
    }
    return original(method, params);
  });
  const upload = jest
    .spyOn(remoteUploads, 'uploadAttachments')
    .mockImplementation(async (attachments, _files, _request, signal, progress, _saved, save) => {
      save([
        {
          fileEntryId: attachments[0].fileEntryId,
          sourceFileEntryId: attachments[0].fileEntryId,
          metadata: {
            uploadId: 'staged-id',
            filename: 'report.pdf',
            mediaType: 'application/pdf',
            byteLength: 10,
          },
        },
      ]);
      progress(5, 10);
      started();
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      );
      return [];
    });
  try {
    const send = test.source.send(snapshot!.sendTarget!, '', [
      {
        fileEntryId: FileEntryIdSchema.parse('12345678-1234-4234-8234-123456789abc'),
        name: 'report.pdf',
        mediaType: 'application/pdf',
      },
    ]);
    await uploading;
    test.source.cancelUpload(test.source.getState().upload!.id);
    expect(test.source.getCommands()[0]).toMatchObject({
      status: 'rejected',
      error: 'UPLOAD_CANCELLED',
    });
    const restored = new RemoteAgentActions(
      'pc:pairing-scope',
      test.journal,
      async () => {
        throw new Error('Cancelled command recovered');
      },
      () => {},
    );
    expect(restored.get()[0]).toMatchObject({ status: 'rejected', error: 'UPLOAD_CANCELLED' });
    expect(await send).toMatchObject({ status: 'rejected', error: 'UPLOAD_CANCELLED' });
    await settle();
    expect(test.source.getState().upload).toBeUndefined();
    expect(test.request.mock.calls.filter(([method]) => method === 'agent.messages.send')).toEqual(
      [],
    );
    finishCleanup();
  } finally {
    upload.mockRestore();
    unobserve();
    test.source.dispose();
    await test.source.drain();
  }
});

it('classifies an already closed session as retryable instead of a local file failure', async () => {
  const test = fixture();
  test.request.mockRejectedValueOnce(new DesktopUnreachableError(['connection closed']));
  await expect(
    test.source.listAgents(undefined, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'CONNECTION_LOST', retryable: true });
  test.source.dispose();
  await test.source.drain();
});

it('keeps an unavailable history content ref unmaterialized without caching the degraded fallback', async () => {
  const cache = new RemoteSessionReadCache();
  const test = fixture(cache);
  const ref = {
    contentId: 'evicted-blob',
    revision: '1',
    byteLength: 4,
    sha256: integrity.sha256(new TextEncoder().encode('body')),
    mediaType: 'text/plain',
  };
  let available = false;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.sessions.get') return { session: test.projection.session };
    if (method === 'agent.messages.list')
      return {
        items: [
          { messageId: 'u1', revision: '1', role: 'user', status: 'success', partsMode: 'paged' },
          {
            messageId: 'a1',
            revision: '2',
            role: 'assistant',
            status: 'success',
            partsMode: 'paged',
          },
        ],
        nextCursor: null,
      };
    if (method === 'agent.parts.list') {
      if (params.messageId === 'u1') {
        return {
          items: [
            {
              partId: 'p-user',
              messageId: 'u1',
              order: 1,
              revision: '1',
              kind: 'text',
              state: 'completed',
              content: { text: 'Build iOS release' },
            },
          ],
          nextCursor: null,
        };
      }
      return {
        items: [
          {
            partId: 'p-missing',
            messageId: 'a1',
            order: 1,
            revision: '1',
            kind: 'text',
            state: 'completed',
            content: { ref },
          },
        ],
        nextCursor: null,
      };
    }
    if (method === 'agent.content.read') {
      if (!available) {
        throw new RemoteFailureError({
          reason: 'NOT_FOUND',
          message: 'evicted',
        });
      }
      return { ...ref, offset: '0', nextOffset: '4', eof: true, dataBase64: 'Ym9keQ==' };
    }
    throw new Error(method);
  });
  const signal = new AbortController().signal;
  await test.source.readSession('s', signal);
  const degraded = await test.source.history('s', '1', undefined, signal);
  expect(degraded.items.map((item) => item.id)).toEqual(['u1', 'a1']);
  expect(degraded.items[0].parts[0]).toMatchObject({
    kind: 'text',
    text: 'Build iOS release',
    complete: true,
  });
  expect(degraded.items[1].parts[0]).toMatchObject({
    kind: 'text',
    text: '',
    complete: false,
  });
  expect(test.source.peekSession('s')?.history?.complete).toBe(false);

  available = true;
  const recovered = await test.source.history('s', '1', undefined, signal);
  expect(recovered.items[1].parts[0]).toMatchObject({
    kind: 'text',
    text: 'body',
    complete: true,
  });
  expect(test.source.peekSession('s')?.history?.complete).toBe(true);
  test.source.dispose();
  await test.source.drain();
});

it('keeps concurrent historyIndex and history reads isolated while fencing historyIndex on epoch changes', async () => {
  const cache = new RemoteSessionReadCache();
  const test = fixture(cache);
  const entry = cache.entry('pc', test.lease.scope, test.lease.grantId, 's');
  cache.setEpoch(entry, 'epoch-1');
  let releaseHistory!: () => void;
  const waitHistory = new Promise<void>((resolve) => {
    releaseHistory = resolve;
  });
  let releaseIndex!: () => void;
  const waitIndex = new Promise<void>((resolve) => {
    releaseIndex = resolve;
  });
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.messages.list') {
      if (params.historyRevision === '1') {
        await waitHistory;
        return {
          items: [
            {
              messageId: 'm1',
              revision: '1',
              role: 'assistant',
              status: 'success',
              partsMode: 'paged',
            },
          ],
          nextCursor: null,
        };
      }
      if (params.historyRevision === '2') {
        return agentMethods['agent.messages.list'].result.parse({
          items: [
            { messageId: 'm2', revision: '1', role: 'user', status: 'success', partsMode: 'paged' },
          ],
          nextCursor: null,
          userTurnCount: 100,
        });
      }
      await waitIndex;
      return {
        items: [
          { messageId: 'm3', revision: '1', role: 'user', status: 'success', partsMode: 'paged' },
        ],
        nextCursor: null,
      };
    }
    if (method === 'agent.parts.list') {
      return {
        items: [
          {
            partId: `p-${params.messageId}`,
            messageId: params.messageId,
            order: 1,
            revision: '1',
            kind: 'text',
            state: 'completed',
            content: { text: `text-${params.messageId}` },
          },
        ],
        nextCursor: null,
      };
    }
    throw new Error(method);
  });

  const signal = new AbortController().signal;
  const historyPromise = test.source.history('s', '1', undefined, signal);
  await settle();
  const index = await test.source.historyIndex('s', '2', undefined, signal);
  expect(index).toMatchObject({ items: [{ id: 'm2', role: 'user' }], userTurnCount: 100 });
  releaseHistory();
  await expect(historyPromise).resolves.toMatchObject({
    items: [{ id: 'm1' }],
  });

  const epochIndexPromise = test.source.historyIndex('s', '3', undefined, signal);
  await settle();
  cache.setEpoch(entry, 'epoch-2');
  releaseIndex();
  await expect(epochIndexPromise).rejects.toMatchObject({ code: 'REVISION_EXPIRED' });

  test.source.dispose();
  await test.source.drain();
});

it('clears stale state.reason when lease transitions to ready or offline without a reason', async () => {
  const test = fixture();
  test.request.mockRejectedValueOnce(
    new RemoteFailureError({ reason: 'UPGRADE_REQUIRED', message: 'Upgrade desktop' }),
  );
  await expect(test.source.listAgents(undefined, new AbortController().signal)).rejects.toThrow();
  expect(test.source.getState().reason).toBe('upgrade-required');

  test.setState({ status: 'ready' });
  expect(test.source.getState().status).toBe('ready');
  expect(test.source.getState().reason).toBeUndefined();

  test.setState({ status: 'suspended', reason: 'disconnected' });
  expect(test.source.getState().reason).toBe('disconnected');
  test.setState({ status: 'ready' });
  expect(test.source.getState().reason).toBeUndefined();
  test.setState({ status: 'offline' });
  expect(test.source.getState().status).toBe('offline');
  expect(test.source.getState().reason).toBeUndefined();

  test.source.dispose();
  await test.source.drain();
});

it('does not deadlock tracking when onInterrupt fires while lease stays ready and resumes on foreground', async () => {
  let appStateListener: ((state: AppStateStatus) => void) | undefined;
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListener = listener;
    return { remove: jest.fn() };
  });
  try {
    const test = backgroundFixture();
    test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
    const unobserve = test.source.observe('s', () => {});
    await settle();
    unobserve();
    expect(test.source.hasPendingExecution()).toBe(true);
    expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(true);

    test.startTurn.mock.calls[0]![0].onInterrupt?.(new Error('Background expired'));
    expect(test.turn.retire).toHaveBeenCalledTimes(1);
    expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(false);

    appStateListener?.('active');
    expect(test.startTurn).toHaveBeenCalledTimes(2);
    expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(true);

    test.startTurn.mock.calls[1]![0].onInterrupt?.(new Error('Background expired again'));
    expect(test.lease.setBackgroundRequired).toHaveBeenLastCalledWith(false);
    test.notify({
      method: 'agent.events',
      params: {
        sessionId: 's',
        streamEpoch: 'epoch',
        subscriptionId: 'sub',
        events: [
          {
            seq: '1',
            kind: 'execution.updated',
            payload: {
              executionId: 'e',
              status: 'completed',
              durable: true,
              messageId: 'm',
              history: { historyRevision: '1', messageRevision: '1' },
            },
          },
        ],
      },
    });
    await settle();
    expect(test.source.hasPendingExecution()).toBe(false);
    expect(test.turn.finish).not.toHaveBeenCalled();

    test.source.dispose();
    await test.source.drain();
  } finally {
    spy.mockRestore();
  }
});

it('retires background reply instead of finishing as cancelled when scope disposes', async () => {
  const test = backgroundFixture();
  test.projection.executions.e = { executionId: 'e', status: 'running', durable: false };
  test.source.observe('s', () => {});
  await settle();
  test.source.dispose();
  await test.source.drain();
  expect(test.turn.retire).toHaveBeenCalledTimes(1);
  expect(test.turn.finish).not.toHaveBeenCalled();
});

it('heals an incomplete large live text part after readResource retry succeeds', async () => {
  const test = fixture();
  const body = 'recovered large response';
  const bytes = new TextEncoder().encode(body);
  const ref = {
    contentId: 'large-1',
    revision: '1',
    byteLength: String(bytes.length),
    mediaType: 'text/plain',
    sha256: integrity.sha256(bytes),
  };
  test.projection.messages.m = {
    messageId: 'm',
    revision: '1',
    role: 'assistant',
    status: 'success',
    partIds: ['p'],
  };
  test.projection.parts.p = {
    partId: 'p',
    revision: '1',
    kind: 'text',
    state: 'completed',
    content: { ref },
  };
  let available = false;
  const original = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.content.read') {
      if (!available)
        throw new RemoteFailureError({ reason: 'NOT_FOUND', message: 'Temporarily missing' });
      return {
        ...ref,
        offset: '0',
        nextOffset: String(bytes.length),
        eof: true,
        dataBase64: fromByteArray(bytes),
      };
    }
    return original(method, params);
  });
  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const degradedPart = snapshot!.messages[0].parts[0];
  expect(degradedPart).toMatchObject({
    kind: 'text',
    text: '',
    complete: false,
    resource: expect.any(String),
  });

  available = true;
  if (degradedPart.kind !== 'text' || !degradedPart.resource) throw new Error('Expected text part');
  await expect(
    test.source.readResource(degradedPart.resource, new AbortController().signal),
  ).resolves.toEqual({ kind: 'text', text: body });
  await settle();
  expect(snapshot!.messages[0].parts[0]).toMatchObject({
    kind: 'text',
    text: body,
    complete: true,
  });
  test.source.dispose();
  await test.source.drain();
});

it('triggers resync when a recovered agent.commands.get receipt settles with CONFLICT (M-B3)', async () => {
  const test = fixture();
  const original = test.request.getMockImplementation()!;
  let sentCount = 0;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.messages.send') {
      sentCount++;
      throw new RemoteTransportError('timeout', 'Reply lost');
    }
    if (method === 'agent.commands.get') {
      return {
        commandId: params.commandId,
        method: 'agent.messages.send',
        status: 'rejected',
        admittedAt: '2026-09-22T00:00:00.000Z',
        error: { reason: 'CONFLICT', message: 'Stale idle revision' },
      };
    }
    if (method === 'agent.sessions.get') {
      return {
        session: {
          ...test.projection.session,
          idleRevision: 'rev-fresh',
          updatedAt: '2026-09-22T00:01:00.000Z',
        },
      };
    }
    return original(method, params);
  });

  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  const sendPromise = test.source.send(snapshot!.sendTarget!, 'hello');
  const command = await sendPromise;
  expect(sentCount).toBe(1);
  expect(command.status).toBe('pending');

  // Reconnect triggers recovery -> agent.commands.get returns CONFLICT -> scope must resync!
  test.setState({ status: 'ready' });
  await settle();
  await settle();

  expect(test.request.mock.calls.some(([method]) => method === 'agent.sessions.get')).toBe(true);
  expect(test.source.hasPendingExecution()).toBe(false);
  test.source.dispose();
  await test.source.drain();
});

it('clears pending execution tracking when a reconnected idle checkpoint has an evicted journal (M-B6)', async () => {
  const test = backgroundFixture();
  const original = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.messages.send') {
      return {
        commandId: params.commandId,
        method,
        status: 'applied',
        sessionId: 's',
        executionId: 'exec-evicted',
        admittedAt: '2026-09-22T00:00:00.000Z',
      };
    }
    return original(method, params);
  });

  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  await test.source.send(snapshot!.sendTarget!, 'run');
  expect(test.source.hasPendingExecution()).toBe(true);

  // Disconnect; Desktop finishes exec-evicted and evicts its idle journal on a new epoch.
  test.setState({ status: 'offline' });
  await settle();
  test.projection.cursor.streamEpoch = 'epoch-2';
  delete test.projection.session.activeExecutionId;
  test.projection.session.idleRevision = '2';
  test.projection.executions = {};
  test.setState({ status: 'ready' });
  await settle();
  await settle();

  expect(test.source.hasPendingExecution()).toBe(false);
  test.source.dispose();
  await test.source.drain();
});

it('clears pending execution when recovered receipt settles after a fresh idle checkpoint (M-B6)', async () => {
  const test = backgroundFixture();
  const original = test.request.getMockImplementation()!;
  let resolveRecovery: ((value: unknown) => void) | undefined;
  let recoveryCommandId = '';
  test.request.mockImplementation(async (method, params) => {
    if (method === 'agent.messages.send') {
      throw new RemoteTransportError('closed', 'drop');
    }
    if (method === 'agent.commands.get') {
      recoveryCommandId = (params as { commandId: string }).commandId;
      return new Promise((resolve) => {
        resolveRecovery = resolve;
      }) as never;
    }
    return original(method, params);
  });

  let snapshot: RemoteSessionSnapshot | undefined;
  test.source.observe('s', (value) => {
    snapshot = value;
  });
  await settle();
  await test.source.send(snapshot!.sendTarget!, 'run');
  expect(test.source.hasPendingExecution()).toBe(true);

  test.setState({ status: 'offline' });
  await settle();
  test.projection.cursor.streamEpoch = 'epoch-2';
  delete test.projection.session.activeExecutionId;
  test.projection.session.idleRevision = '2';
  test.projection.executions = {};
  test.setState({ status: 'ready' });
  await settle();
  await settle();

  // Idle checkpoint is already current before recovery resolves with the evicted executionId.
  resolveRecovery?.({
    commandId: recoveryCommandId,
    method: 'agent.messages.send',
    status: 'applied',
    sessionId: 's',
    executionId: 'exec-evicted',
    admittedAt: '2026-09-22T00:00:00.000Z',
  });
  await settle();
  await settle();

  expect(test.source.hasPendingExecution()).toBe(false);
  test.source.dispose();
  await test.source.drain();
});

it('re-attaches approval actions to the recreated background reply card after onInterrupt and foreground resume (M-B7)', async () => {
  let appStateListener: ((state: AppStateStatus) => void) | undefined;
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListener = listener;
    return { remove: jest.fn() };
  });
  const test = backgroundFixture();
  try {
    test.projection.executions.e = {
      executionId: 'e',
      status: 'awaiting-approval',
      durable: false,
    };
    test.projection.interactions.i1 = {
      interactionId: 'i1',
      executionId: 'e',
      toolCallId: 'tc1',
      kind: 'decision',
      status: 'pending',
      summary: 'Approve shell',
      revision: '1',
      inputDigest: 'b'.repeat(64),
    };
    test.source.observe('s', () => {});
    await settle();
    expect(test.turn.setInteraction).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'approval', id: 'i1' }),
    );

    // OS interrupts background protection; reply is retired.
    const onInterrupt = test.startTurn.mock.calls[0][0].onInterrupt as () => void;
    onInterrupt();
    test.turn.setInteraction.mockClear();

    // Foreground resume recreates the reply card and must re-wire the pending approval interaction.
    appStateListener?.('active');
    await settle();
    expect(test.turn.setInteraction).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'approval', id: 'i1' }),
    );
  } finally {
    spy.mockRestore();
    test.source.dispose();
    await test.source.drain();
  }
});

it('degrades sessionManagement and agentControls on additive-param UPGRADE_REQUIRED without setting connection-wide upgrade-required', async () => {
  const test = fixture();
  const baseRequest = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method: string, params: any) => {
    if (method === 'agent.sessions.list' && ('search' in params || 'inTrash' in params)) {
      throw new RemoteFailureError({ reason: 'UPGRADE_REQUIRED', message: 'Old desktop' });
    }
    if (method === 'agent.sessions.create' && 'effort' in params) {
      throw new RemoteFailureError({ reason: 'UPGRADE_REQUIRED', message: 'Old desktop' });
    }
    return baseRequest(method, params);
  });

  await expect(
    test.source.listSessions(undefined, undefined, new AbortController().signal, {
      search: 'test',
    }),
  ).rejects.toMatchObject({ code: 'UPGRADE_REQUIRED' });
  expect(test.source.getState().sessionManagement).toBe(false);
  expect(test.source.getState().reason).toBeUndefined();

  await expect(
    test.source.start({
      draftId: 'draft-effort',
      agentId: 'a',
      workspaceId: 'w',
      effort: { controlId: 'thought', value: 'high' },
      text: 'hi',
    }),
  ).resolves.toMatchObject({ status: 'rejected', error: 'UPGRADE_REQUIRED' });
  expect(test.source.getState().agentControls).toBe(false);
  expect(test.source.getState().reason).toBeUndefined();

  test.source.dispose();
  await test.source.drain();
});

it('preserves direct session updates in live snapshots and readCache even when updatedAt is unchanged or optional fields are cleared', async () => {
  const cache = new RemoteSessionReadCache();
  const test = fixture(cache);
  let latestSnapshot: RemoteSessionSnapshot | undefined;
  const baseRequest = test.request.getMockImplementation()!;
  let currentPinned: boolean | undefined;
  test.request.mockImplementation(async (method: string, params: any) => {
    if (method === 'agent.sessions.update') {
      if (params.pinned !== undefined) currentPinned = params.pinned;
      return {
        session: {
          ...test.projection.session,
          ...(currentPinned !== undefined ? { pinned: currentPinned } : {}),
          ...(params.completed ? { completedAt: '2026-09-22T00:00:00.000Z' } : {}),
        },
      };
    }
    return baseRequest(method, params);
  });

  test.source.observe('s', (snapshot) => {
    latestSnapshot = snapshot;
  });
  await settle();

  await test.source.updateSession({ sessionId: 's', pinned: true, completed: true });
  expect(latestSnapshot?.session.pinned).toBe(true);
  expect(latestSnapshot?.session.completedAt).toBe('2026-09-22T00:00:00.000Z');
  const cachedAfterPin = test.source.peekSession('s');
  expect(cachedAfterPin?.session.pinned).toBe(true);
  expect(cachedAfterPin?.session.completedAt).toBe('2026-09-22T00:00:00.000Z');

  // Clearing completedAt with unchanged updatedAt must remove completedAt rather than reverting.
  await test.source.updateSession({ sessionId: 's', completed: false });
  expect(latestSnapshot?.session.completedAt).toBeUndefined();
  expect(test.source.peekSession('s')?.session.completedAt).toBeUndefined();

  // Streaming deltas and history.committed must preserve directSession without rewriting readCache on deltas.
  const readNotifications = jest.fn();
  const unreads = test.source.subscribeReads('s', readNotifications);
  const deliver = (event: Record<string, unknown>) => {
    test.notify({
      method: 'agent.events',
      params: {
        sessionId: 's',
        streamEpoch: 'epoch',
        subscriptionId: 'sub',
        events: [event],
      },
    });
  };
  deliver({
    seq: '1',
    kind: 'history.committed',
    payload: { historyRevision: '2', messages: [] },
  });
  await settle();
  expect(latestSnapshot?.session.pinned).toBe(true);
  expect(latestSnapshot?.session.historyVersion).toBe('2');

  readNotifications.mockClear();
  deliver({
    seq: '2',
    kind: 'message.created',
    payload: {
      messageId: 'm-live',
      revision: '1',
      role: 'assistant',
      status: 'pending',
      partIds: [],
    },
  });
  await settle();
  expect(latestSnapshot?.session.pinned).toBe(true);
  expect(readNotifications).not.toHaveBeenCalled();
  unreads();

  test.source.dispose();
  await test.source.drain();
});

it('rejects mismatched direct command receipts with PROTOCOL_ERROR', async () => {
  const test = fixture();
  const baseRequest = test.request.getMockImplementation()!;
  test.request.mockImplementation(async (method: string, params: any) => {
    if (method === 'agent.sessions.delete') {
      return {
        commandId: 'wrong-command-id',
        method,
        status: 'applied',
        admittedAt: '2026-09-22T00:00:00.000Z',
        sessionId: params.sessionId,
      };
    }
    return baseRequest(method, params);
  });

  await expect(test.source.deleteSession('s')).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' });
  test.source.dispose();
  await test.source.drain();
});
