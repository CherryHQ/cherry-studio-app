import { DataApiErrorFactory } from '@/shared/data/api/errors';

import {
  hasReplyingSessionForAgents,
  isReplyingListStatus,
  isReplyingTurnStatus,
} from '../activeReplyGuard';

describe('activeReplyGuard', () => {
  test('classifies replying turn and list statuses', () => {
    expect(isReplyingTurnStatus('running')).toBe(true);
    expect(isReplyingTurnStatus('cancelling')).toBe(true);
    expect(isReplyingTurnStatus('awaiting-approval')).toBe(true);
    expect(isReplyingTurnStatus('awaiting-input')).toBe(true);
    expect(isReplyingTurnStatus('completed')).toBe(false);
    expect(isReplyingTurnStatus('failed')).toBe(false);
    expect(isReplyingTurnStatus(null)).toBe(false);

    expect(isReplyingListStatus('running')).toBe(true);
    expect(isReplyingListStatus('awaiting-approval')).toBe(true);
    expect(isReplyingListStatus('awaiting-input')).toBe(true);
    expect(isReplyingListStatus('unread')).toBe(false);
    expect(isReplyingListStatus('failed')).toBe(false);
    expect(isReplyingListStatus(undefined)).toBe(false);
  });

  test('fast-paths synchronously when no local session is replying', () => {
    const get = jest.fn();
    const result = hasReplyingSessionForAgents(
      {
        getSessionStatusIds: () => ['s1'],
        getSessionStatus: () => ({ turnId: 't1', status: 'completed' }),
      },
      { get } as never,
      ['agent-1'],
    );
    expect(result).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });

  test('returns true only when an active replying session belongs to one of the target agents', async () => {
    const get = jest.fn(async (path: string) => {
      if (path === '/agent-sessions/s1') {
        return { id: 's1', agentId: 'agent-1' };
      }
      if (path === '/agent-sessions/s2') {
        return { id: 's2', agentId: 'agent-2' };
      }
      throw DataApiErrorFactory.notFound('AgentSession', path);
    });
    const agent = {
      getSessionStatusIds: () => ['s1', 's2'],
      getSessionStatus: (id: string) =>
        id === 's1'
          ? { turnId: 't1', status: 'running' as const }
          : { turnId: 't2', status: 'completed' as const },
    };

    await expect(hasReplyingSessionForAgents(agent, { get } as never, ['agent-1'])).resolves.toBe(
      true,
    );
    await expect(hasReplyingSessionForAgents(agent, { get } as never, ['agent-2'])).resolves.toBe(
      false,
    );
  });

  test('ignores 404 session lookups (such as private subagents) and rejects on unexpected errors', async () => {
    const agent = {
      getSessionStatusIds: () => ['subagent-1'],
      getSessionStatus: () => ({ turnId: 't1', status: 'running' as const }),
    };

    const notFoundGet = jest.fn(async () => {
      throw DataApiErrorFactory.notFound('AgentSession', 'subagent-1');
    });
    await expect(
      hasReplyingSessionForAgents(agent, { get: notFoundGet } as never, ['agent-1']),
    ).resolves.toBe(false);

    const dbErrorGet = jest.fn(async () => {
      throw new Error('database is locked');
    });
    await expect(
      hasReplyingSessionForAgents(agent, { get: dbErrorGet } as never, ['agent-1']),
    ).rejects.toThrow('database is locked');
  });
});
