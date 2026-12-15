import {
  TeamAgentError,
  teamAgentDraftKey,
  teamDraftKey,
  type TeamAgentModule,
  type TeamConversation,
  type TeamSession,
  type TeamSubmitResult,
} from '@/shared/contracts/teamAgent';

import { startTeamSessionAndSend } from '../startTeamSessionAndSend';

function createFakeModule({
  contextKey = 'ctx-1',
  initialDraft = '',
  initialState = { phase: 'current', view: null, submitting: false },
  createSession = async (agentId: string) => ({
    agentId,
    sessionId: 'session-1',
    canDelete: true,
  }),
  refresh = async () => {},
  send = async () => 'accepted' as TeamSubmitResult,
}: {
  contextKey?: string | null;
  initialDraft?: string;
  initialState?: ReturnType<TeamConversation['getState']>;
  createSession?: (agentId: string) => Promise<TeamSession>;
  refresh?: () => Promise<void>;
  send?: (input: string) => Promise<TeamSubmitResult>;
} = {}) {
  const drafts = new Map<string, string>();
  const draftListeners = new Map<string, Set<() => void>>();
  const draftKey = teamAgentDraftKey(contextKey ?? 'ctx-1', 'agent-1');
  if (initialDraft) drafts.set(draftKey, initialDraft);
  const dispose = jest.fn();
  const conversation: TeamConversation = {
    getState: () => initialState,
    subscribe: () => () => {},
    refresh: jest.fn(refresh),
    loadOlder: jest.fn(async () => {}),
    readPartContent: jest.fn(async () => ''),
    setActive: jest.fn(),
    send: jest.fn(async (input) => {
      const result = await send(input);
      if (result === 'accepted' && currentContextKey) {
        const key = teamDraftKey(currentContextKey, { agentId: 'agent-1', sessionId: 'session-1' });
        if (drafts.get(key)?.trim() === input.trim()) drafts.delete(key);
      }
      return result;
    }),
    stop: jest.fn(async () => {}),
    respond: jest.fn(async () => {}),
    dispose,
  };
  let currentContextKey = contextKey;
  const module: TeamAgentModule = {
    getState: () => ({
      context: currentContextKey ? { bindingId: 'binding-1', key: currentContextKey } : null,
      phase: currentContextKey ? 'ready' : 'disabled',
      agents: [],
    }),
    subscribe: () => () => {},
    subscribeSessions: () => () => {},
    getSessionStatus: () => undefined,
    subscribeSessionStatus: () => () => {},
    refresh: jest.fn(async () => {}),
    listSessions: jest.fn(async () => []),
    createSession: jest.fn(createSession),
    deleteSession: jest.fn(async () => {}),
    readDetail: jest.fn(async () => ({ skills: [], mcp: [] })),
    readPortrait: jest.fn(async () => undefined),
    observe: jest.fn(() => conversation),
    readDraft: (key) => drafts.get(key) ?? '',
    writeDraft: (key, text) => {
      const previous = drafts.get(key) ?? '';
      if (previous === text) return;
      if (text) drafts.set(key, text);
      else drafts.delete(key);
      for (const listener of draftListeners.get(key) ?? []) listener();
    },
    subscribeDraft: (key, listener) => {
      const set = draftListeners.get(key) ?? new Set();
      set.add(listener);
      draftListeners.set(key, set);
      return () => set.delete(listener);
    },
  };
  return {
    module,
    drafts,
    draftKey,
    conversation,
    dispose,
    setContextKey: (next: string | null) => {
      currentContextKey = next;
    },
  };
}

describe('startTeamSessionAndSend', () => {
  it('creates a session, transfers the draft, sends, calls onSessionCreated, and disposes the observer', async () => {
    const fake = createFakeModule({ initialDraft: 'hello team' });
    const onSessionCreated = jest.fn();

    const result = await startTeamSessionAndSend({
      module: fake.module,
      contextKey: 'ctx-1',
      agentId: 'agent-1',
      text: 'hello team',
      draftKey: fake.draftKey,
      onSessionCreated,
    });

    expect(result).toEqual({
      session: { agentId: 'agent-1', sessionId: 'session-1', canDelete: true },
      status: 'accepted',
    });
    expect(fake.module.createSession).toHaveBeenCalledWith('agent-1');
    expect(fake.conversation.refresh).toHaveBeenCalledTimes(1);
    expect(fake.conversation.send).toHaveBeenCalledWith('hello team');
    expect(onSessionCreated).toHaveBeenCalledWith(
      {
        agentId: 'agent-1',
        sessionId: 'session-1',
        canDelete: true,
      },
      fake.conversation,
    );
    expect(fake.dispose).toHaveBeenCalledTimes(1);
    expect(fake.drafts.size).toBe(0);
  });

  it('skips refresh for a seeded sendable session, forwards requestId, and transfers ownership when handed off', async () => {
    const fake = createFakeModule({
      initialDraft: 'hello fast',
      initialState: {
        phase: 'current',
        submitting: false,
        view: {
          messages: [],
          run: null,
          pending: [],
          canSend: true,
          canStop: false,
          canRespond: false,
        },
      },
    });
    const onSessionCreated = jest.fn(() => true);

    const result = await startTeamSessionAndSend({
      module: fake.module,
      contextKey: 'ctx-1',
      agentId: 'agent-1',
      text: 'hello fast',
      draftKey: fake.draftKey,
      requestId: 'req-42',
      onSessionCreated,
    });

    expect(result.status).toBe('accepted');
    expect(fake.conversation.refresh).not.toHaveBeenCalled();
    expect(fake.conversation.send).toHaveBeenCalledWith('hello fast', false, 'req-42');
    expect(onSessionCreated).toHaveBeenCalledWith(
      { agentId: 'agent-1', sessionId: 'session-1', canDelete: true },
      fake.conversation,
    );
    expect(fake.dispose).not.toHaveBeenCalled();
  });

  it('keeps the original draft intact and does not call onSessionCreated when createSession fails', async () => {
    const fake = createFakeModule({
      initialDraft: 'keep draft',
      createSession: async () => {
        throw new TeamAgentError('unavailable');
      },
    });
    const onSessionCreated = jest.fn();

    await expect(
      startTeamSessionAndSend({
        module: fake.module,
        contextKey: 'ctx-1',
        agentId: 'agent-1',
        text: 'keep draft',
        draftKey: fake.draftKey,
        onSessionCreated,
      }),
    ).rejects.toThrow(TeamAgentError);

    expect(onSessionCreated).not.toHaveBeenCalled();
    expect(fake.module.readDraft(fake.draftKey)).toBe('keep draft');
  });

  it('moves the draft to the created session key and invokes onSessionCreated on unknown submission', async () => {
    const fake = createFakeModule({
      initialDraft: 'ambiguous prompt',
      send: async () => 'unknown',
    });
    const onSessionCreated = jest.fn();

    const result = await startTeamSessionAndSend({
      module: fake.module,
      contextKey: 'ctx-1',
      agentId: 'agent-1',
      text: 'ambiguous prompt',
      draftKey: fake.draftKey,
      onSessionCreated,
    });

    expect(result.status).toBe('unknown');
    expect(onSessionCreated).toHaveBeenCalledTimes(1);
    expect(fake.module.readDraft(fake.draftKey)).toBe('');
    expect(
      fake.module.readDraft(teamDraftKey('ctx-1', { agentId: 'agent-1', sessionId: 'session-1' })),
    ).toBe('ambiguous prompt');
    expect(fake.dispose).toHaveBeenCalledTimes(1);
  });

  it('moves the submitted text and keeps edits made while creating the session', async () => {
    const created = Promise.withResolvers<TeamSession>();
    const fake = createFakeModule({
      initialDraft: 'A',
      createSession: () => created.promise,
      send: async () => 'unknown',
    });
    const pending = startTeamSessionAndSend({
      module: fake.module,
      contextKey: 'ctx-1',
      agentId: 'agent-1',
      text: 'A',
      draftKey: fake.draftKey,
      onSessionCreated: jest.fn(),
    });
    fake.module.writeDraft(fake.draftKey, 'B');
    const session = { agentId: 'agent-1', sessionId: 'session-1', canDelete: true };
    created.resolve(session);
    await pending;

    expect(fake.module.readDraft(teamDraftKey('ctx-1', session))).toBe('A');
    expect(fake.module.readDraft(fake.draftKey)).toBe('B');
  });

  it('keeps newly typed identical draft text when optimistic send clears the origin draft before or during createSession', async () => {
    const created = Promise.withResolvers<TeamSession>();
    const fake = createFakeModule({
      initialDraft: 'same text',
      createSession: () => created.promise,
      send: async () => 'accepted',
    });
    const pending = startTeamSessionAndSend({
      module: fake.module,
      contextKey: 'ctx-1',
      agentId: 'agent-1',
      text: 'same text',
      draftKey: fake.draftKey,
      onSessionCreated: jest.fn(),
    });
    // Optimistic clear effect flushes after send starts, then user returns and types the same text again.
    fake.module.writeDraft(fake.draftKey, '');
    fake.module.writeDraft(fake.draftKey, 'same text');
    created.resolve({ agentId: 'agent-1', sessionId: 'session-1', canDelete: true });
    await pending;

    expect(fake.module.readDraft(fake.draftKey)).toBe('same text');
  });

  it('switches to the created session and preserves the draft when refresh fails after session creation', async () => {
    const fake = createFakeModule({
      initialDraft: 'retry me',
      refresh: async () => {
        throw new TeamAgentError('offline');
      },
    });
    const onSessionCreated = jest.fn();

    await expect(
      startTeamSessionAndSend({
        module: fake.module,
        contextKey: 'ctx-1',
        agentId: 'agent-1',
        text: 'retry me',
        draftKey: fake.draftKey,
        onSessionCreated,
      }),
    ).rejects.toThrow(TeamAgentError);

    expect(onSessionCreated).toHaveBeenCalledWith(
      {
        agentId: 'agent-1',
        sessionId: 'session-1',
        canDelete: true,
      },
      fake.conversation,
    );
    expect(
      fake.module.readDraft(teamDraftKey('ctx-1', { agentId: 'agent-1', sessionId: 'session-1' })),
    ).toBe('retry me');
    expect(fake.dispose).toHaveBeenCalledTimes(1);
  });

  it('throws retired without creating a session when the context key no longer matches', async () => {
    const fake = createFakeModule({ contextKey: 'ctx-2', initialDraft: 'stale' });
    const onSessionCreated = jest.fn();

    await expect(
      startTeamSessionAndSend({
        module: fake.module,
        contextKey: 'ctx-1',
        agentId: 'agent-1',
        text: 'stale',
        draftKey: fake.draftKey,
        onSessionCreated,
      }),
    ).rejects.toMatchObject({ code: 'retired' });

    expect(fake.module.createSession).not.toHaveBeenCalled();
    expect(onSessionCreated).not.toHaveBeenCalled();
  });
});
