import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';
import type { RemoteMcpServer } from '@/shared/data/types/mcpServer';

import { createMcpServerMutations } from '../mcpServerMutations';

function server(overrides: Partial<RemoteMcpServer> = {}): RemoteMcpServer {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    disabledTools: [],
    endpointUrl: 'https://example.com/mcp',
    id: 'server-1',
    isEnabled: true,
    name: 'Server',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function createMutationsSubject() {
  const current = server();
  const runtime = {
    invalidateServer: jest.fn(),
    forgetOAuthAuthorization: jest.fn(async () => undefined),
  };
  const servers = {
    create: jest.fn(async () => current),
    delete: jest.fn(async () => ['a', 'b']),
    getById: jest.fn(async () => current),
    update: jest.fn(async (_id: string, input: Partial<RemoteMcpServer>) => server(input)),
  };
  return { mutations: createMcpServerMutations({ runtime, servers }), runtime, servers };
}

describe('createMcpServerMutations', () => {
  it('publishes committed changes once and includes tool discovery only for connection changes', async () => {
    const { mutations, servers } = createMutationsSubject();
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      servers.update.mockRejectedValueOnce(new Error('stale revision'));
      await expect(mutations.updateServer('server-1', { name: 'Rejected' })).rejects.toThrow(
        'stale revision',
      );
      expect(changed).not.toHaveBeenCalled();
      await mutations.updateServer('server-1', { name: 'New' });
      await mutations.updateServer('server-1', { endpointUrl: 'https://new.example/mcp' });
      await mutations.removeServer('server-1');
      const profile = ['/mcp-servers', '/mcp-servers/server-1'];
      const connection = [...profile, '/mcp-servers/server-1/tools'];
      expect(changed.mock.calls).toEqual([
        [profile],
        [connection],
        [[...connection, '/agents/a/tool-bindings', '/agents/b/tool-bindings']],
      ]);
    } finally {
      unsubscribe();
    }
  });

  it('revokes the native grant only after deleting its owning connection', async () => {
    const { mutations, runtime, servers } = createMutationsSubject();
    const oauth = { authorizationId: 'grant-id', clientId: 'client-id' };
    servers.getById.mockResolvedValue(server({ oauth }));
    servers.delete.mockImplementation(async () => {
      expect(runtime.forgetOAuthAuthorization).not.toHaveBeenCalled();
      return [];
    });
    await mutations.removeServer('server-1');
    expect(runtime.forgetOAuthAuthorization).toHaveBeenCalledWith(oauth.authorizationId);
  });

  it('publishes deletions even when post-commit authorization cleanup fails', async () => {
    const { mutations, runtime, servers } = createMutationsSubject();
    servers.getById.mockResolvedValue(
      server({ oauth: { authorizationId: 'grant-id', clientId: 'client-id' } }),
    );
    runtime.forgetOAuthAuthorization.mockRejectedValueOnce(new Error('cleanup failed'));
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      servers.delete.mockRejectedValueOnce(new Error('rollback'));
      await expect(mutations.removeServer('server-1')).rejects.toThrow('rollback');
      expect(changed).not.toHaveBeenCalled();
      await expect(mutations.removeServer('server-1')).rejects.toThrow('cleanup failed');
      expect(changed).toHaveBeenCalledTimes(1);
      expect(changed).toHaveBeenCalledWith(expect.arrayContaining(['/agents/a/tool-bindings']));
    } finally {
      unsubscribe();
    }
  });

  it('creates without touching the runtime', async () => {
    const { mutations, runtime, servers } = createMutationsSubject();

    await mutations.createServer({
      endpointUrl: 'https://example.com/mcp',
      isEnabled: true,
      name: 'Server',
    });

    expect(servers.create).toHaveBeenCalled();
    expect(runtime.invalidateServer).not.toHaveBeenCalled();
  });

  it('invalidates the runtime and reports changed tools after a URL change', async () => {
    const { mutations, runtime } = createMutationsSubject();

    const result = await mutations.updateServer('server-1', {
      endpointUrl: 'https://example.com/new-mcp',
    });

    expect(result.toolsChanged).toBe(true);
    expect(runtime.invalidateServer).toHaveBeenCalledWith('server-1');
  });

  it('invalidates the authenticated runtime after a header change', async () => {
    const { mutations, runtime } = createMutationsSubject();

    const result = await mutations.updateServer('server-1', {
      headers: { Authorization: 'Bearer next-token' },
    });

    expect(result.toolsChanged).toBe(true);
    expect(runtime.invalidateServer).toHaveBeenCalledWith('server-1');
  });

  it('preserves the last runtime snapshot when a server is disabled', async () => {
    const { mutations, runtime } = createMutationsSubject();

    await mutations.updateServer('server-1', { isEnabled: false });

    expect(runtime.invalidateServer).toHaveBeenCalledWith('server-1', {
      preserveSnapshot: true,
    });
  });

  it('reports unchanged tools when a rename skips the runtime', async () => {
    const { mutations, runtime, servers } = createMutationsSubject();

    await expect(mutations.updateServer('server-1', { name: 'Renamed' })).resolves.toMatchObject({
      toolsChanged: false,
    });
    expect(servers.getById).not.toHaveBeenCalled();
    expect(runtime.invalidateServer).not.toHaveBeenCalled();
  });

  it('invalidates runtime state after removing a server', async () => {
    const { mutations, runtime, servers } = createMutationsSubject();

    await mutations.removeServer('server-1');

    expect(servers.delete).toHaveBeenCalledWith('server-1');
    expect(runtime.invalidateServer).toHaveBeenCalledWith('server-1');
  });
});
