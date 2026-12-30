import type { DesktopConnections, DesktopDomainLease } from '@/backend/services/desktopConnections';
import type { RemoteSessionLivePreview } from '@/shared/contracts/remoteAgent';

import { RemoteAgentRuntime } from '../RemoteAgentRuntime';
import { RemoteAgentScope, type SessionLivePreview } from '../RemoteAgentScope';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
const mockScopes: ReturnType<typeof mockScope>[] = [];
function mockScope(lease: DesktopDomainLease) {
  let status = 'ready';
  let pending = false;
  let executing = false;
  const operations = new Set<() => void>();
  const executionListeners = new Set<() => void>();
  const drain = deferred<void>();
  const unsubscribe = jest.fn();
  const scope = {
    scope: 'scope',
    draftScope: lease.scope,
    listAgents: jest.fn(async () => ({ items: [] })),
    getAgent: jest.fn(async () => ({ id: 'agent-1' })),
    updateAgentControls: jest.fn(async () => ({ id: 'agent-1' })),
    setSessionModel: jest.fn(async () => ({ id: 'session-1' })),
    setSessionEffort: jest.fn(async () => ({ id: 'session-1' })),
    setSessionConfigOption: jest.fn(async () => ({ id: 'session-1' })),
    prepareSessionControls: jest.fn(async () => ({ id: 'session-1' })),
    updateSession: jest.fn(async () => ({ id: 'session-1' })),
    deleteSession: jest.fn(async () => undefined),
    restoreSession: jest.fn(async () => undefined),
    setSessionWorkspace: jest.fn(async () => ({ id: 'session-1' })),
    listAttention: jest.fn(async () => ({ items: [] })),
    syncCatalog: jest.fn(async () => ({ agents: [], sessions: [], reset: false })),
    listFollowups: jest.fn(async () => ({ items: [] })),
    enqueueFollowup: jest.fn(async () => undefined),
    steerFollowup: jest.fn(async () => undefined),
    editFollowup: jest.fn(async () => undefined),
    reorderFollowups: jest.fn(async () => undefined),
    withdrawFollowup: jest.fn(async () => undefined),
    setFollowupsPaused: jest.fn(async () => undefined),
    tasks: {
      list: jest.fn(async () => ({ items: [] })),
      listSessions: jest.fn(async () => ({ items: [] })),
      listRuns: jest.fn(async () => ({ items: [] })),
    },
    hasPendingExecution: () => pending || executing,
    subscribeExecution: (listener: () => void) => {
      executionListeners.add(listener);
      return () => {
        executionListeners.delete(listener);
      };
    },
    getState: () => ({ status }),
    getCommands: () => (pending ? [{ id: 'command', status: 'pending' }] : []),
    getStarts: () => [],
    subscribeOperations: (listener: () => void) => {
      operations.add(listener);
      return () => {
        operations.delete(listener);
      };
    },
    subscribeState: () => unsubscribe,
    dispose: jest.fn(() => {
      status = 'retired';
      lease.release();
    }),
    drain: () => drain.promise,
    admitted() {
      pending = true;
    },
    settled() {
      pending = false;
      for (const listener of operations) listener();
    },
    executing(value: boolean) {
      executing = value;
      for (const listener of executionListeners) listener();
    },
    finishDrain() {
      drain.resolve();
    },
    unsubscribe,
  };
  return scope;
}
jest.mock('../RemoteAgentScope', () => ({
  RemoteAgentScope: jest.fn((lease: DesktopDomainLease) => {
    const scope = mockScope(lease);
    mockScopes.push(scope);
    return scope;
  }),
}));
const signal = () => new AbortController().signal;
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
let runtime: RemoteAgentRuntime;
let retain: jest.Mock;
let prewarmAgent: jest.Mock;
let lease: DesktopDomainLease;
let invalidate: Parameters<DesktopConnections['subscribeInvalidation']>[0];
beforeEach(async () => {
  mockScopes.length = 0;
  lease = {
    scope: 'binding',
    grantId: 'grant',
    release: jest.fn(),
  } as unknown as DesktopDomainLease;
  retain = jest.fn(async () => lease);
  prewarmAgent = jest.fn();
  runtime = new RemoteAgentRuntime();
  runtime.configure({
    connections: {
      retain,
      prewarmAgent,
      revoke: jest.fn(),
      subscribeInvalidation(listener) {
        invalidate = listener;
        return () => undefined;
      },
    },
    journal: {} as never,
  });
  await runtime._doInit();
});
afterEach(async () => {
  for (const scope of mockScopes) scope.finishDrain();
  await runtime._doStop();
  await runtime._doDestroy();
});

it('hands an in-flight first page to the selected binding without activating a speculative scope', async () => {
  const pending = deferred<{ items: { agentId: string; name: string }[] }>();
  const request = jest.fn(() => pending.promise);
  prewarmAgent.mockResolvedValue({
    scope: 'binding',
    signal: signal(),
    release: jest.fn(),
    ready: async () => ({ request }),
  });
  const warming = runtime.prewarm('pc', 'agents', signal());
  await settle();
  expect(mockScopes).toHaveLength(0);
  const source = await runtime.open('pc', signal());
  const firstPage = source.listAgents(undefined, signal());
  pending.resolve({ items: [{ agentId: 'a', name: 'Research' }] });
  await warming;
  await expect(firstPage).resolves.toMatchObject({ items: [{ id: 'a', name: 'Research' }] });
  expect(request).toHaveBeenCalledTimes(1);
  expect(mockScopes[0].listAgents).not.toHaveBeenCalled();
  await source.listAgents(undefined, signal());
  expect(mockScopes[0].listAgents).toHaveBeenCalledTimes(1);
  source.dispose();
});

it('warms the transport alone for the sessions view', async () => {
  const request = jest.fn();
  const ready = jest.fn(async () => ({ request }));
  prewarmAgent.mockResolvedValue({ scope: 'binding', signal: signal(), release: jest.fn(), ready });
  await runtime.prewarm('pc', 'sessions', signal());
  expect(prewarmAgent).toHaveBeenCalledTimes(1);
  expect(ready).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
  expect(mockScopes).toHaveLength(0);
});

it.each(['agents', 'sessions'] as const)(
  'releases the speculative lease immediately in %s view when the desktop is offline',
  async (view) => {
    const release = jest.fn();
    prewarmAgent.mockResolvedValue({
      scope: 'binding',
      signal: signal(),
      release,
      ready: async () => {
        throw new Error('offline');
      },
    });
    await expect(runtime.prewarm('pc', view, signal())).rejects.toThrow('offline');
    expect(release).toHaveBeenCalledTimes(1);
  },
);

it('does not send a speculative agent list request if selection starts while prewarm is acquiring', async () => {
  const pendingLease = deferred<DesktopDomainLease>();
  prewarmAgent.mockReturnValue(pendingLease.promise);
  const dial = deferred<DesktopDomainLease>();
  retain.mockReturnValue(dial.promise);
  const request = jest.fn();
  const warming = runtime.prewarm('pc', 'agents', signal());
  const opening = runtime.open('pc', signal());
  pendingLease.resolve({
    scope: 'binding',
    signal: signal(),
    release: jest.fn(),
    ready: async () => ({ request }),
  } as unknown as DesktopDomainLease);
  await warming;
  expect(request).not.toHaveBeenCalled();
  dial.resolve(lease);
  const source = await opening;
  source.dispose();
});

it('ignores a prepared catalog after the desktop binding changes', async () => {
  prewarmAgent.mockResolvedValue({
    scope: 'old-binding',
    signal: signal(),
    release: jest.fn(),
    ready: async () => ({
      request: async () => ({ items: [{ agentId: 'retired', name: 'Old' }] }),
    }),
  });
  await runtime.prewarm('pc', 'agents', signal());
  const source = await runtime.open('pc', signal());
  await expect(source.listAgents(undefined, signal())).resolves.toEqual({ items: [] });
  source.dispose();
});

it('one cancelled acquisition cannot release the scope awaited by another route', async () => {
  const dial = deferred<DesktopDomainLease>();
  retain.mockReturnValue(dial.promise);
  const cancelled = new AbortController();
  const first = runtime.open('pc', cancelled.signal);
  const second = runtime.open('pc', signal());
  cancelled.abort();
  dial.resolve(lease);
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  const source = await second;
  expect(retain).toHaveBeenCalledTimes(1);
  expect(source.getState().status).toBe('ready');
  expect(lease.release).not.toHaveBeenCalled();
  source.dispose();
  expect(lease.release).toHaveBeenCalledTimes(1);
});

it('attaches passive listeners when a matching scope appears and releases them on close', async () => {
  const preview = { connectionStatus: 'ready', current: false } as const;
  const detach = jest.fn();
  const getLiveSessionPreview = jest.fn(() => preview);
  const subscribeLiveSession = jest.fn((_sessionId: string, _listener: () => void) => detach);
  jest.mocked(RemoteAgentScope).mockImplementationOnce((lease) => {
    const scope = Object.assign(mockScope(lease), { getLiveSessionPreview, subscribeLiveSession });
    mockScopes.push(scope);
    return scope as unknown as RemoteAgentScope;
  });
  const listener = jest.fn();
  const other = jest.fn();
  const unsubscribe = runtime.subscribeLiveSession('pc', 'session', listener);
  const unsubscribeOther = runtime.subscribeLiveSession('other-pc', 'session', other);
  expect(runtime.peekLiveSession('pc', 'session')).toBeUndefined();
  expect(retain).not.toHaveBeenCalled();

  const source = await runtime.open('pc', signal());
  expect(listener).toHaveBeenCalledTimes(1);
  expect(other).not.toHaveBeenCalled();
  expect(runtime.peekLiveSession('pc', 'session')).toBe(preview);
  expect(getLiveSessionPreview).toHaveBeenCalledWith('session');
  const second = jest.fn();
  const unsubscribeSecond = runtime.subscribeLiveSession('pc', 'session', second);
  expect(subscribeLiveSession).toHaveBeenCalledTimes(1);
  expect(subscribeLiveSession.mock.calls[0][0]).toBe('session');
  subscribeLiveSession.mock.calls[0][1]();
  expect(second).toHaveBeenCalledTimes(1);
  unsubscribeSecond();
  expect(detach).not.toHaveBeenCalled();
  source.dispose();
  expect(detach).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenCalledTimes(3);
  expect(second).toHaveBeenCalledTimes(1);
  expect(runtime.peekLiveSession('pc', 'session')).toBeUndefined();
  unsubscribe();
  unsubscribeOther();
  expect(retain).toHaveBeenCalledTimes(1);
});

it('supports passive callers while a legacy scope is open', async () => {
  const source = await runtime.open('pc', signal());
  const listener = jest.fn();
  const unsubscribe = runtime.subscribeLiveSession('pc', 'session', listener);
  expect(runtime.peekLiveSession('pc', 'session')).toBeUndefined();
  unsubscribe();
  source.dispose();
  expect(listener).not.toHaveBeenCalled();
});

it.each([
  ['completed', 'agent'],
  ['failed', undefined],
] as const)(
  'retains a %s preview when the idle scope closes and clears it on invalidation',
  async (executionState, domain) => {
    const terminal: RemoteSessionLivePreview = {
      connectionStatus: 'ready',
      current: true,
      executionState,
    };
    jest.mocked(RemoteAgentScope).mockImplementationOnce((lease) => {
      const scope = Object.assign(mockScope(lease), {
        getLivePreviewSessionIds: () => ['session'],
        getLiveSessionPreview: () => terminal,
      });
      mockScopes.push(scope);
      return scope as unknown as RemoteAgentScope;
    });
    const source = await runtime.open('pc', signal());
    const scope = mockScopes[0];
    scope.executing(true);
    source.dispose();
    await settle();
    expect(lease.release).not.toHaveBeenCalled();
    scope.executing(false);
    await settle();
    expect(lease.release).toHaveBeenCalledTimes(1);
    const first = runtime.peekLiveSession('pc', 'session');
    const second = runtime.peekLiveSession('pc', 'session');
    expect(first).toBe(terminal);
    expect(first).toBe(second);

    const listener = jest.fn(() => runtime.peekLiveSession('pc', 'session'));
    const unsubscribe = runtime.subscribeLiveSession('pc', 'session', listener);
    const reopened = await runtime.open('pc', signal());
    expect(runtime.peekLiveSession('pc', 'session')).toBe(terminal);
    reopened.dispose();
    expect(runtime.peekLiveSession('pc', 'session')).toBe(terminal);

    invalidate({ connectionId: 'other-pc', domain: 'agent' });
    invalidate({ connectionId: 'pc', domain: 'configuration' });
    expect(runtime.peekLiveSession('pc', 'session')).toBe(terminal);
    invalidate({ connectionId: 'pc', domain });
    expect(runtime.peekLiveSession('pc', 'session')).toBeUndefined();
    expect(listener).toHaveLastReturnedWith(undefined);
    unsubscribe();
  },
);

it('preserves confirmed status through sparse scopes while showing newer execution state', async () => {
  const terminal: SessionLivePreview = {
    connectionStatus: 'ready',
    current: true,
    executionState: 'completed',
    terminal: { id: 'first', epoch: 'epoch', version: '1' },
  };
  const sparse: SessionLivePreview = { connectionStatus: 'ready', current: false };
  let live = terminal;
  const mockLiveScope = (lease: DesktopDomainLease) => {
    const scope = Object.assign(mockScope(lease), {
      getLivePreviewSessionIds: () => ['session'],
      getLiveSessionPreview: () => live,
    });
    mockScopes.push(scope);
    return scope as unknown as RemoteAgentScope;
  };
  jest
    .mocked(RemoteAgentScope)
    .mockImplementationOnce(mockLiveScope)
    .mockImplementationOnce(mockLiveScope);
  (await runtime.open('pc', signal())).dispose();
  live = sparse;
  const reopened = await runtime.open('pc', signal());
  expect(runtime.peekLiveSession('pc', 'session')).toBe(terminal);
  live = { ...sparse, connectionStatus: 'suspended' };
  expect(runtime.peekLiveSession('pc', 'session')).toBe(live);
  live = { ...sparse, executionState: 'pending-confirm' };
  expect(runtime.peekLiveSession('pc', 'session')).toBe(live);
  live = { ...sparse, executionState: 'running' };
  expect(runtime.peekLiveSession('pc', 'session')).toBe(live);
  live = { ...sparse, pendingInteraction: { id: 'approval', title: 'Approve', kind: 'decision' } };
  expect(runtime.peekLiveSession('pc', 'session')).toBe(live);
  live = {
    ...terminal,
    terminal: { id: 'second', epoch: 'epoch', version: '2' },
  };
  const followup = live;
  expect(runtime.peekLiveSession('pc', 'session')).toBe(followup);
  reopened.dispose();
  invalidate({ connectionId: 'pc', domain: 'agent', grantId: 'other-grant' });
  expect(runtime.peekLiveSession('pc', 'session')).toBe(followup);
  invalidate({ connectionId: 'pc', domain: 'agent', grantId: 'grant' });
  expect(runtime.peekLiveSession('pc', 'session')).toBeUndefined();
});

it("retires a released caller's task capability while another caller retains the shared scope", async () => {
  const first = await runtime.open('pc', signal());
  const second = await runtime.open('pc', signal());
  const tasks = first.tasks;
  first.dispose();
  expect(lease.release).not.toHaveBeenCalled();
  expect(() => tasks.list(undefined, signal())).toThrow('Source released');
  expect(() => tasks.listSessions('task', undefined, signal())).toThrow('Source released');
  expect(() => tasks.listRuns('task', undefined, signal())).toThrow('Source released');
  expect(mockScopes[0].tasks.list).not.toHaveBeenCalled();
  await expect(second.tasks.list(undefined, signal())).resolves.toEqual({ items: [] });
  second.dispose();
});

it('retains admitted work after the last route leaves, then drains it before host shutdown completes', async () => {
  const source = await runtime.open('pc', signal());
  const scope = mockScopes[0];
  scope.admitted();
  source.dispose();
  expect(lease.release).not.toHaveBeenCalled();
  scope.settled();
  await settle();
  expect(lease.release).toHaveBeenCalledTimes(1);
  let stopped = false;
  const stop = runtime._doStop().then(() => {
    stopped = true;
  });
  await settle();
  expect(stopped).toBe(false);
  scope.finishDrain();
  await stop;
  expect(stopped).toBe(true);
});

it('closes a late acquisition during shutdown without constructing a new scope', async () => {
  const dial = deferred<DesktopDomainLease>();
  retain.mockReturnValue(dial.promise);
  const opening = runtime.open('pc', signal());
  const stopping = runtime._doStop();
  dial.resolve(lease);
  await expect(opening).rejects.toMatchObject({ name: 'AbortError' });
  await stopping;
  expect(mockScopes).toHaveLength(0);
  expect(lease.release).toHaveBeenCalledTimes(1);
});

it('releases a scope when every waiting consumer cancels before acquisition completes', async () => {
  const dial = deferred<DesktopDomainLease>();
  retain.mockReturnValue(dial.promise);
  const first = new AbortController();
  const second = new AbortController();
  const openings = [runtime.open('pc', first.signal), runtime.open('pc', second.signal)];
  first.abort();
  second.abort();
  dial.resolve(lease);
  const results = await Promise.allSettled(openings);
  expect(results.every((result) => result.status === 'rejected')).toBe(true);
  expect(lease.release).toHaveBeenCalledTimes(1);
});

it('unsubscribes a released source exactly once even when the consumer later cleans up', async () => {
  const source = await runtime.open('pc', signal());
  const cleanup = source.subscribeState(() => {});
  source.dispose();
  const count = mockScopes[0].unsubscribe.mock.calls.length;
  cleanup();
  source.dispose();
  expect(mockScopes[0].unsubscribe).toHaveBeenCalledTimes(count);
  expect(lease.release).toHaveBeenCalledTimes(1);
});

it('retains running execution after receipts settle and disposes only after the execution ends', async () => {
  const source = await runtime.open('pc', signal());
  const scope = mockScopes[0]!;
  scope.executing(true);
  source.dispose();
  await settle();
  expect(lease.release).not.toHaveBeenCalled();
  scope.executing(false);
  await settle();
  expect(lease.release).toHaveBeenCalledTimes(1);
});

it('forwards all extension RemoteAgentSource methods and rejects calls after dispose', async () => {
  const source = await runtime.open('pc', signal());
  const scope = mockScopes[0]!;
  const abort = signal();

  const forwardedCalls: Array<[keyof typeof source, () => unknown]> = [
    ['getAgent', () => source.getAgent!('agent-1', 'session-1', abort)],
    [
      'updateAgentControls',
      () => source.updateAgentControls!({ agentId: 'agent-1', reasoningEffort: 'high' }),
    ],
    [
      'setSessionModel',
      () => source.setSessionModel!('session-1', { providerId: 'p', modelId: 'm' }),
    ],
    [
      'setSessionEffort',
      () => source.setSessionEffort!({ sessionId: 'session-1', controlId: 'c', value: 'high' }),
    ],
    [
      'setSessionConfigOption',
      () => source.setSessionConfigOption!({ sessionId: 'session-1', configId: 'k', value: true }),
    ],
    ['prepareSessionControls', () => source.prepareSessionControls!('session-1', abort)],
    ['updateSession', () => source.updateSession!({ sessionId: 'session-1', title: 'New' })],
    ['deleteSession', () => source.deleteSession!('session-1')],
    ['restoreSession', () => source.restoreSession!('session-1')],
    ['setSessionWorkspace', () => source.setSessionWorkspace!('session-1', { kind: 'system' })],
    ['listAttention', () => source.listAttention!({ agentId: 'agent-1' }, abort)],
    ['syncCatalog', () => source.syncCatalog!({ sinceRevision: '1' }, abort)],
    ['listFollowups', () => source.listFollowups!('session-1', undefined, abort)],
    [
      'enqueueFollowup',
      () =>
        source.enqueueFollowup!({
          sessionId: 'session-1',
          text: 'hi',
          mode: 'queue',
        }),
    ],
    [
      'steerFollowup',
      () =>
        source.steerFollowup!({
          sessionId: 'session-1',
          followupId: 'f-1',
          expectedRevision: '1',
          expectedExecutionId: 'exec-1',
        }),
    ],
    [
      'editFollowup',
      () =>
        source.editFollowup!({
          sessionId: 'session-1',
          followupId: 'f-1',
          expectedRevision: '1',
          text: 'edited',
        }),
    ],
    [
      'reorderFollowups',
      () =>
        source.reorderFollowups!({
          sessionId: 'session-1',
          expectedOrder: ['f-1'],
          order: ['f-1'],
        }),
    ],
    [
      'withdrawFollowup',
      () => source.withdrawFollowup!({ sessionId: 'session-1', followupId: 'f-1' }),
    ],
    [
      'setFollowupsPaused',
      () => source.setFollowupsPaused!({ sessionId: 'session-1', paused: true }),
    ],
  ];

  for (const [name, invoke] of forwardedCalls) {
    expect(typeof source[name]).toBe('function');
    await invoke();
    expect(scope[name as keyof typeof scope]).toHaveBeenCalledTimes(1);
  }

  source.dispose();

  for (const [, invoke] of forwardedCalls) {
    expect(() => invoke()).toThrow('Source released');
  }
});
