import type {
  TeamAgentModule,
  TeamDirectoryState,
  TeamSession,
  TeamSessionStatus,
} from '@/shared/contracts/teamAgent';

import { createTeamConversationSource } from '../createTeamConversationSource';

const ready: TeamDirectoryState = {
  context: { bindingId: 'enterprise', key: 'account' },
  phase: 'ready',
  agents: [{ id: 'agent', name: 'Agent', canCreateSession: true }],
};
const denied: TeamDirectoryState = {
  ...ready,
  phase: 'error',
  failure: 'not-visible',
  agents: [],
};
const session = { agentId: 'agent', sessionId: 'session', canDelete: true };

function fixture(initial = ready) {
  let directory = initial;
  const directoryListeners = new Set<() => void>();
  const sessionListeners = new Set<(agentId?: string) => void>();
  const listSessions = jest.fn<Promise<TeamSession[]>, [string, AbortSignal]>(async () => [
    session,
  ]);
  const refresh = jest.fn(async () => {});
  const getSessionStatus = jest.fn((): TeamSessionStatus | undefined => undefined);
  const unsubscribeStatus = jest.fn();
  const subscribeSessionStatus = jest.fn(() => unsubscribeStatus);
  const module: TeamAgentModule = {
    getState: () => directory,
    subscribe: (listener) => {
      directoryListeners.add(listener);
      return () => directoryListeners.delete(listener);
    },
    subscribeSessions: (listener) => {
      sessionListeners.add(listener);
      return () => sessionListeners.delete(listener);
    },
    getSessionStatus,
    subscribeSessionStatus,
    refresh,
    listSessions,
    createSession: async () => session,
    deleteSession: async () => {},
    readDetail: async () => ({ skills: [], mcp: [] }),
    readPortrait: async () => undefined,
    observe: () => {
      throw new Error('Unexpected conversation observation');
    },
    readDraft: () => '',
    writeDraft: () => {},
  };
  return {
    source: createTeamConversationSource('enterprise', module),
    listSessions,
    refresh,
    getSessionStatus,
    subscribeSessionStatus,
    unsubscribeStatus,
    publishDirectory(next: TeamDirectoryState) {
      directory = next;
      for (const listener of directoryListeners) listener();
    },
    publishSessions(agentId?: string) {
      for (const listener of sessionListeners) listener(agentId);
    },
  };
}

it('starts disabled when the directory has already denied access', () => {
  const { source } = fixture(denied);
  expect(source.state.getSnapshot().availability).toEqual({
    state: 'disabled',
    reason: 'not-authorized',
  });
  source.dispose();
});

it('clears cached session actions on access denial and enables the source on recovery', async () => {
  const { source, listSessions, publishDirectory } = fixture();
  const { signal } = new AbortController();
  const { items } = await source.catalog.listSessions({}, undefined, signal);
  const address = items[0].ref;
  expect(source.catalog.previewSession!(address, {}).remove).toBeDefined();

  const late = Promise.withResolvers<(typeof session)[]>();
  listSessions.mockReturnValueOnce(late.promise);
  const pending = source.catalog.listSessions({}, undefined, signal);
  publishDirectory(denied);
  late.resolve([session]);
  await pending;
  expect(source.state.getSnapshot().availability).toEqual({
    state: 'disabled',
    reason: 'not-authorized',
  });
  expect(source.catalog.previewSession!(address, {}).remove).toBeUndefined();

  publishDirectory(ready);
  expect(source.state.getSnapshot().availability).toEqual({ state: 'enabled' });
  expect(source.catalog.previewSession!(address, {}).remove).toBeUndefined();
  source.dispose();
});

it('emits session changes explicitly or when directory content changes', () => {
  const { source, publishDirectory, publishSessions } = fixture();
  const listener = jest.fn();
  const unsubscribe = source.catalog.subscribe!(listener);
  publishDirectory(ready);
  publishDirectory({ ...ready, agents: ready.agents.map((agent) => ({ ...agent })) });
  publishDirectory({
    ...ready,
    agents: ready.agents.map((agent) => ({ ...agent, avatarUri: 'portrait' })),
  });
  expect(listener).not.toHaveBeenCalled();

  publishSessions();
  publishDirectory({ ...ready, agents: [] });
  expect(listener.mock.calls).toEqual([['sessions'], ['agents'], ['sessions']]);
  unsubscribe();
  publishSessions();
  publishDirectory(ready);
  expect(listener).toHaveBeenCalledTimes(3);
  source.dispose();
});

it('refreshes a ready directory when listing agents and includes its portrait and team metadata', async () => {
  const { source, refresh } = fixture({
    ...ready,
    agents: [
      {
        id: 'a1',
        name: 'Researcher',
        groupName: 'Data Team',
        canCreateSession: true,
        avatarUri: 'portrait',
      },
      { id: 'a2', name: 'Helper', groupName: 'Helper', canCreateSession: true },
    ],
  });
  const { items } = await source.catalog.listAgents(undefined, new AbortController().signal);

  expect(refresh).toHaveBeenCalledTimes(1);
  expect(items).toEqual([
    expect.objectContaining({
      id: 'a1',
      name: 'Researcher',
      groupName: 'Data Team',
      avatarUri: 'portrait',
      source: { kind: 'team', bindingId: 'enterprise' },
      configuration: 'unknown',
    }),
    expect.objectContaining({
      id: 'a2',
      name: 'Helper',
      source: { kind: 'team', bindingId: 'enterprise' },
      configuration: 'unknown',
    }),
  ]);
  expect(items[1]).not.toHaveProperty('groupName');
  await source.catalog.listSessions(
    { agent: items[0].ref },
    undefined,
    new AbortController().signal,
  );
  expect(refresh).toHaveBeenCalledTimes(1);
  source.dispose();
});

it('reads status from the decoded session reference even without cached delete metadata', () => {
  const { source, getSessionStatus, subscribeSessionStatus, unsubscribeStatus, publishDirectory } =
    fixture();
  getSessionStatus.mockReturnValue('awaiting-approval');
  const address = { source: source.ref, sessionId: JSON.stringify(['agent', 'session']) };
  const preview = source.catalog.previewSession!(address, {});
  expect(preview.remove).toBeUndefined();
  expect(preview.status?.getSnapshot()).toBe('awaiting-approval');
  expect(getSessionStatus).toHaveBeenCalledWith({ agentId: 'agent', sessionId: 'session' });
  const listener = jest.fn();
  const unsubscribe = preview.status?.subscribe(listener);
  expect(subscribeSessionStatus).toHaveBeenCalledWith(
    { agentId: 'agent', sessionId: 'session' },
    listener,
  );
  unsubscribe?.();
  expect(unsubscribeStatus).toHaveBeenCalledTimes(1);
  expect(source.catalog.previewSession!({ ...address, sessionId: 'invalid' }, {})).toEqual({});
  publishDirectory({ ...ready, context: null });
  expect(preview.status?.getSnapshot()).toBeUndefined();
  source.dispose();
});

it('scopes session notifications by agentId and reuses cached peer sessions on flat reload', async () => {
  const twoAgents: TeamDirectoryState = {
    ...ready,
    agents: [
      { id: 'a1', name: 'Agent 1', canCreateSession: true },
      { id: 'a2', name: 'Agent 2', canCreateSession: true },
    ],
  };
  const { source, listSessions, publishSessions } = fixture(twoAgents);
  listSessions.mockImplementation(async (agentId: string) => [
    { agentId, sessionId: `s-${agentId}`, canDelete: true },
  ]);
  const { signal } = new AbortController();

  await source.catalog.listSessions({}, undefined, signal);
  expect(listSessions.mock.calls.map(([id]) => id)).toEqual(['a1', 'a2']);

  const listener = jest.fn();
  const unsubscribe = source.catalog.subscribe!(listener);
  publishSessions('a1');
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener.mock.calls[0][0]).toBe('sessions');
  expect(listener.mock.calls[0][1]).toBeDefined();

  listSessions.mockClear();
  const reloaded = await source.catalog.listSessions({}, undefined, signal);
  expect(listSessions.mock.calls.map(([id]) => id)).toEqual(['a1']);
  expect(reloaded.items.map((item) => item.agentId)).toEqual(['a1', 'a2']);
  expect(reloaded.items.map((item) => item.ref.sessionId)).toEqual([
    JSON.stringify(['a1', 's-a1']),
    JSON.stringify(['a2', 's-a2']),
  ]);

  listener.mockClear();
  publishSessions();
  expect(listener).toHaveBeenCalledWith('sessions');
  listSessions.mockClear();
  await source.catalog.listSessions({}, undefined, signal);
  expect(listSessions.mock.calls.map(([id]) => id)).toEqual(['a1', 'a2']);

  unsubscribe();
  source.dispose();
});

it('suppresses self agents invalidation during listAgents refresh while still notifying sessions', async () => {
  const { source, refresh, publishDirectory } = fixture({ ...ready, phase: 'loading', agents: [] });
  refresh.mockImplementationOnce(async () => {
    publishDirectory(ready);
  });
  const listener = jest.fn();
  const unsubscribe = source.catalog.subscribe!(listener);

  await source.catalog.listAgents(undefined, new AbortController().signal);
  expect(listener.mock.calls).toEqual([['sessions']]);

  listener.mockClear();
  publishDirectory({ ...ready, agents: [] });
  expect(listener.mock.calls).toEqual([['agents'], ['sessions']]);

  unsubscribe();
  source.dispose();
});

it('prevents stale in-flight listSessions responses from overwriting agentSessions after invalidation', async () => {
  const twoAgents: TeamDirectoryState = {
    ...ready,
    agents: [
      { id: 'a1', name: 'Agent 1', canCreateSession: true },
      { id: 'a2', name: 'Agent 2', canCreateSession: true },
    ],
  };
  const { source, listSessions, publishSessions } = fixture(twoAgents);
  const staleA1 = Promise.withResolvers<TeamSession[]>();
  const validA2 = Promise.withResolvers<TeamSession[]>();
  listSessions.mockImplementation(async (agentId: string) =>
    agentId === 'a1' ? staleA1.promise : validA2.promise,
  );
  const { signal } = new AbortController();

  const initialLoad = source.catalog.listSessions({}, undefined, signal);
  await Promise.resolve();
  publishSessions('a1');
  staleA1.resolve([{ agentId: 'a1', sessionId: 'stale-a1', canDelete: true }]);
  validA2.resolve([{ agentId: 'a2', sessionId: 's-a2', canDelete: true }]);
  await initialLoad;

  listSessions.mockClear();
  listSessions.mockImplementation(async (agentId: string) => [
    { agentId, sessionId: `fresh-${agentId}`, canDelete: true },
  ]);
  const reloaded = await source.catalog.listSessions({}, undefined, signal);

  expect(listSessions.mock.calls.map(([id]) => id)).toEqual(['a1']);
  expect(reloaded.items.map((item) => item.ref.sessionId)).toEqual([
    JSON.stringify(['a1', 'fresh-a1']),
    JSON.stringify(['a2', 's-a2']),
  ]);
  source.dispose();
});

it('bumps sessionActionsRevision when canDelete changes and keeps status readable references stable', async () => {
  const { source, listSessions } = fixture();
  const address = { source: source.ref, sessionId: JSON.stringify(['agent', 's1']) };
  const revisionListener = jest.fn();
  const unsubscribe = source.catalog.sessionActionsRevision!.subscribe(revisionListener);

  const before = source.catalog.previewSession!(address, {});
  expect(before.remove).toBeUndefined();
  expect(source.catalog.sessionActionsRevision?.getSnapshot()).toBe(0);

  listSessions.mockResolvedValueOnce([{ agentId: 'agent', sessionId: 's1', canDelete: true }]);
  await source.catalog.listSessions({}, undefined, new AbortController().signal);
  expect(source.catalog.sessionActionsRevision?.getSnapshot()).toBe(1);
  expect(revisionListener).toHaveBeenCalledTimes(1);

  const after = source.catalog.previewSession!(address, {});
  expect(after.remove).toBeDefined();
  expect(after.status).toBe(before.status);

  // Stale listSessions responses must not overwrite newer permissions after invalidation.
  const staleLoad = Promise.withResolvers<TeamSession[]>();
  const staleFixture = fixture();
  const staleAddress = {
    source: staleFixture.source.ref,
    sessionId: JSON.stringify(['agent', 's-race']),
  };
  const staleListener = jest.fn();
  const unsubStale = staleFixture.source.catalog.sessionActionsRevision!.subscribe(staleListener);
  let call = 0;
  staleFixture.listSessions.mockImplementation(async () => {
    call += 1;
    if (call === 1) return staleLoad.promise;
    return [{ agentId: 'agent', sessionId: 's-race', canDelete: false }];
  });
  const firstRead = staleFixture.source.catalog.listSessions(
    {},
    undefined,
    new AbortController().signal,
  );
  await Promise.resolve();
  staleFixture.publishSessions('agent');
  await staleFixture.source.catalog.listSessions({}, undefined, new AbortController().signal);
  expect(staleFixture.source.catalog.previewSession!(staleAddress, {}).remove).toBeUndefined();

  staleLoad.resolve([{ agentId: 'agent', sessionId: 's-race', canDelete: true }]);
  await firstRead;
  expect(staleFixture.source.catalog.previewSession!(staleAddress, {}).remove).toBeUndefined();
  expect(staleListener).not.toHaveBeenCalled();

  unsubStale();
  staleFixture.source.dispose();
  unsubscribe();
  source.dispose();
});
