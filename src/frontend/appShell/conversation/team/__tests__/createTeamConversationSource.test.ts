import type {
  TeamAgentModule,
  TeamDirectoryState,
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
  const sessionListeners = new Set<() => void>();
  const listSessions = jest.fn(async () => [session]);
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
    publishSessions() {
      for (const listener of sessionListeners) listener();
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
