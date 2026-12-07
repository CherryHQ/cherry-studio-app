import { DataApiErrorFactory, ErrorCode } from '@/shared/data/api/errors';

import { isMissingChatAgent, isMissingChatSession, resolveChatRestoreState } from '../chatRestore';

describe('shared chat restore target', () => {
  test('only a missing Agent permits fallback from the detail query', () => {
    expect(isMissingChatAgent(DataApiErrorFactory.notFound('Agent', 'removed'))).toBe(true);
    expect(
      isMissingChatAgent(DataApiErrorFactory.create(ErrorCode.NOT_FOUND, 'Missing route')),
    ).toBe(false);
    expect(isMissingChatAgent(new Error('Database unavailable'))).toBe(false);
  });

  test('only a missing AgentSession permits fallback from the session detail query', () => {
    expect(isMissingChatSession(DataApiErrorFactory.notFound('AgentSession', 'removed'))).toBe(
      true,
    );
    expect(isMissingChatSession(DataApiErrorFactory.notFound('Agent', 'removed'))).toBe(false);
    expect(isMissingChatSession(new Error('Database unavailable'))).toBe(false);
  });

  test('restores the remembered Session when both the Session and its Agent exist', () => {
    expect(
      resolveChatRestoreState({
        agents: { isLoading: true, items: [] },
        lastAgent: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastSession: { isLoading: false, item: { agentId: 'agent-2', id: 'session-9' } },
        sessionAgent: { isLoading: false, items: [{ id: 'agent-2' }] },
      }),
    ).toEqual({
      status: 'ready',
      target: { kind: 'session', sessionId: 'session-9' },
    });
  });

  test('waits while the remembered Session or its owning Agent is loading', () => {
    expect(
      resolveChatRestoreState({
        agents: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastAgent: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastSession: { isLoading: true },
      }),
    ).toEqual({ status: 'loading' });

    expect(
      resolveChatRestoreState({
        agents: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastAgent: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastSession: { isLoading: false, item: { agentId: 'agent-2', id: 'session-9' } },
        sessionAgent: { isLoading: true, items: [] },
      }),
    ).toEqual({ status: 'loading' });
  });

  test('falls back cleanly to a draft when the remembered Session no longer exists', () => {
    expect(
      resolveChatRestoreState({
        agents: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastAgent: { isLoading: false, items: [{ id: 'agent-2' }] },
        lastSession: {
          error: DataApiErrorFactory.notFound('AgentSession', 'deleted-session'),
          isLoading: false,
        },
      }),
    ).toEqual({
      status: 'ready',
      target: { agentId: 'agent-2', kind: 'draft' },
    });
  });

  test('falls back cleanly to a draft when the remembered Session belongs to a deleted Agent', () => {
    expect(
      resolveChatRestoreState({
        agents: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastAgent: { isLoading: false, items: [] },
        lastSession: { isLoading: false, item: { agentId: 'deleted-agent', id: 'session-9' } },
        sessionAgent: {
          error: DataApiErrorFactory.notFound('Agent', 'deleted-agent'),
          isLoading: false,
          items: [],
        },
      }),
    ).toEqual({
      status: 'ready',
      target: { agentId: 'agent-1', kind: 'draft' },
    });
  });

  test('reports unexpected Session or Session-Agent lookup failures instead of opening a draft', () => {
    const sessionError = new Error('Session DB unavailable');
    expect(
      resolveChatRestoreState({
        agents: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastSession: { error: sessionError, isLoading: false },
      }),
    ).toEqual({ error: sessionError, status: 'error' });

    const agentError = new Error('Agent DB unavailable');
    expect(
      resolveChatRestoreState({
        agents: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastSession: { isLoading: false, item: { agentId: 'agent-2', id: 'session-9' } },
        sessionAgent: { error: agentError, isLoading: false, items: [] },
      }),
    ).toEqual({ error: agentError, status: 'error' });
  });

  test('restores the Agent found by ID even when it is outside the first 500 list entries', () => {
    expect(
      resolveChatRestoreState({
        agents: {
          isLoading: false,
          items: Array.from({ length: 500 }, (_, index) => ({ id: `agent-${index + 1}` })),
        },
        lastAgent: { isLoading: false, items: [{ id: 'agent-501' }] },
      }),
    ).toEqual({
      status: 'ready',
      target: { agentId: 'agent-501', kind: 'draft' },
    });
  });

  test.each([undefined, { isLoading: false, items: [] }])(
    'falls back to the first available Agent when the saved selection is absent or missing: %j',
    (lastAgent) => {
      expect(
        resolveChatRestoreState({
          agents: { isLoading: false, items: [{ id: 'agent-1' }, { id: 'agent-2' }] },
          lastAgent,
        }),
      ).toEqual({
        status: 'ready',
        target: { agentId: 'agent-1', kind: 'draft' },
      });
    },
  );

  test('waits for the ID lookup instead of using an already available fallback', () => {
    expect(
      resolveChatRestoreState({
        agents: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastAgent: { isLoading: true, items: [] },
      }),
    ).toEqual({ status: 'loading' });
  });

  test('reports an ID lookup failure instead of treating the Agent as missing', () => {
    const error = new Error('ID lookup failed');
    expect(
      resolveChatRestoreState({
        agents: { isLoading: false, items: [{ id: 'agent-1' }] },
        lastAgent: { error, isLoading: false, items: [] },
      }),
    ).toEqual({ error, status: 'error' });
  });

  test('restores the remembered Agent without waiting for the fallback query', () => {
    expect(
      resolveChatRestoreState({
        agents: { isLoading: true, items: [] },
        lastAgent: { isLoading: false, items: [{ id: 'agent-501' }] },
      }),
    ).toEqual({
      status: 'ready',
      target: { agentId: 'agent-501', kind: 'draft' },
    });
  });

  test('waits for Agents before choosing a draft or empty state', () => {
    expect(
      resolveChatRestoreState({
        agents: { isLoading: true, items: [] },
        lastAgent: { isLoading: false, items: [] },
      }),
    ).toEqual({ status: 'loading' });
  });

  test('reports Agent loading errors instead of opening a draft', () => {
    const error = new Error('Agents unavailable');

    expect(
      resolveChatRestoreState({
        agents: { error, isLoading: false, items: [{ id: 'agent-1' }] },
        lastAgent: { isLoading: false, items: [] },
      }),
    ).toEqual({ error, status: 'error' });
  });

  test('uses the no-Agent empty state when no Agent exists', () => {
    expect(
      resolveChatRestoreState({
        agents: { isLoading: false, items: [] },
        lastAgent: { isLoading: false, items: [] },
      }),
    ).toEqual({ status: 'empty' });
  });
});
