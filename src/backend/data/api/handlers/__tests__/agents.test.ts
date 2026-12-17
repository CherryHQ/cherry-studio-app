import type { AgentService } from '@/backend/data/services/AgentService';

import { type AgentAvatars, createAgentHandlers } from '../agents';

const AGENT_ID = '00000000-0000-4000-8000-000000000001';

function createService() {
  return {
    create: jest.fn(async () => ({})),
    delete: jest.fn(async () => ({ deleted: true })),
    getById: jest.fn(async () => ({})),
    list: jest.fn(async () => ({ items: [], page: 1, total: 0 })),
    reorder: jest.fn(async () => undefined),
    reorderBatch: jest.fn(async () => undefined),
    update: jest.fn(async () => ({})),
  };
}

function createAvatars() {
  return {
    resolveUri: jest.fn(async () => null),
    setAvatar: jest.fn(async () => ({})),
    withUri: jest.fn(async (agent: unknown) => agent),
    withUris: jest.fn(async (agents: unknown) => agents),
  } as unknown as AgentAvatars;
}

describe('agent handlers', () => {
  test('parses list pagination and sorting before delegation', async () => {
    const service = createService();
    const handlers = createAgentHandlers(service as unknown as AgentService, createAvatars());

    await handlers['/agents'].GET({
      query: { page: '2' as never, search: 'research', sortBy: 'updatedAt', sortOrder: 'desc' },
    });

    expect(service.list).toHaveBeenCalledWith({
      limit: 100,
      page: 2,
      search: 'research',
      sortBy: 'updatedAt',
      sortOrder: 'desc',
    });
  });

  test('preserves partial updates and the explicit model clear operation', async () => {
    const service = createService();
    const handlers = createAgentHandlers(service as unknown as AgentService, createAvatars());

    await handlers['/agents/:id'].PATCH({
      body: { model: null },
      params: { id: AGENT_ID },
    });

    expect(service.update).toHaveBeenCalledWith(AGENT_ID, { model: null });

    await expect(
      handlers['/agents/:id'].PATCH({
        body: { model: 'not-a-unique-model-id' } as never,
        params: { id: AGENT_ID },
      }),
    ).rejects.toThrow();
    expect(service.update).toHaveBeenCalledTimes(1);
  });

  test('rejects malformed reorder requests before delegation', async () => {
    const service = createService();
    const handlers = createAgentHandlers(service as unknown as AgentService, createAvatars());

    await expect(
      handlers['/agents/:id/order'].PATCH({
        body: {} as never,
        params: { id: AGENT_ID },
      }),
    ).rejects.toThrow();
    expect(service.reorder).not.toHaveBeenCalled();
  });

  test('accepts Cherry IP presets on create and avatar update while rejecting unknown preset tags', async () => {
    const service = createService();
    const avatars = createAvatars();
    const handlers = createAgentHandlers(service as unknown as AgentService, avatars);

    await handlers['/agents'].POST({
      body: { name: 'Bot', avatar: 'cherry-ip:whale:cobalt' },
    });
    expect(service.create).toHaveBeenCalledWith({
      name: 'Bot',
      avatar: 'cherry-ip:whale:cobalt',
    });

    await expect(
      handlers['/agents'].POST({
        body: { name: 'Bot', avatar: 'cherry-ip:unknown' },
      }),
    ).rejects.toThrow();

    await handlers['/agents/:id/avatar'].PUT({
      body: { preset: 'fox', color: 'emerald' },
      params: { id: AGENT_ID },
    });
    expect(avatars.setAvatar).toHaveBeenCalledWith(AGENT_ID, {
      preset: 'fox',
      color: 'emerald',
    });
  });
});
