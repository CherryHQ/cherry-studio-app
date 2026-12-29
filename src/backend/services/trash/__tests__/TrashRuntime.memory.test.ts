import { removeAgentMemory } from '@/backend/services/agentMemory';
import { removeAgentAvatar } from '@/backend/services/agents/agentAvatarStorage';

import { TrashRuntime } from '..';

jest.mock('@/backend/services/agents/agentAvatarStorage', () => ({
  agentAvatarImages: {},
  removeAgentAvatar: jest.fn(async () => undefined),
}));

jest.mock('@/backend/services/agentMemory', () => ({
  removeAgentMemory: jest.fn(async () => undefined),
}));

jest.mock('@/backend/services/file/storage', () => ({
  deleteInternalEntryFiles: jest.fn(),
  deleteInternalEntryTextCaches: jest.fn(),
}));

describe('TrashRuntime agent memory cleanup', () => {
  const AGENT_ID = '10000000-0000-4000-8000-000000000001';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('removes agent memory only when permanently purging an Agent, not when restoring', async () => {
    const runtime = new TrashRuntime({} as any);
    const restoreAgent = jest.fn(async () => undefined);
    const purgeAgent = jest.fn(async () => ({
      purged: true,
      removedAvatar: 'agent-avatar-file:abc.webp',
      removedAvatarAgentId: AGENT_ID,
    }));
    const get = jest.fn(async () => ({
      id: AGENT_ID,
      kind: 'agent' as const,
      title: 'Test Agent',
      deletedAt: 1_700_000_000_000,
      size: 0,
      thumbnailEntryId: null,
      avatar: 'agent-avatar-file:abc.webp',
      avatarUri: null,
      sessionCount: 0,
    }));
    (runtime as any).entries = { restoreAgent, purgeAgent, get };

    await runtime.restore('agent', AGENT_ID);
    expect(removeAgentMemory).not.toHaveBeenCalled();

    await runtime.delete('agent', AGENT_ID);
    expect(removeAgentAvatar).toHaveBeenCalledWith({}, 'agent-avatar-file:abc.webp', AGENT_ID);
    expect(removeAgentMemory).toHaveBeenCalledWith(AGENT_ID);
  });

  it('removes tombstone agent memory when purging its last historical session', async () => {
    const runtime = new TrashRuntime({} as any);
    const purgeSession = jest.fn(async () => ({
      purged: true,
      removedAvatar: null,
      removedAvatarAgentId: AGENT_ID,
    }));
    const get = jest.fn(async () => ({
      id: 'session-1',
      kind: 'session' as const,
      title: 'Last Session',
      deletedAt: 1_700_000_000_000,
      size: 0,
      thumbnailEntryId: null,
      subtitle: 'Test Agent',
    }));
    (runtime as any).entries = { purgeSession, get };

    await runtime.delete('session', 'session-1');
    expect(removeAgentMemory).toHaveBeenCalledWith(AGENT_ID);
  });
});
