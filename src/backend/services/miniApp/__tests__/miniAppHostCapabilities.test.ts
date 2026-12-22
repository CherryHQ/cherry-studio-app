import { MiniAppError, type MiniAppHostMcpToolSummary } from '@/shared/miniApp';

import {
  MiniAppHostCapabilityRunner,
  redactMiniAppSecrets,
  type MiniAppHostCapabilityExecutor,
} from '../miniAppHostCapabilities';

function makeExecutor(
  overrides: Partial<MiniAppHostCapabilityExecutor> = {},
): MiniAppHostCapabilityExecutor {
  return {
    getCapabilities: jest.fn().mockResolvedValue([]),
    invoke: jest.fn().mockResolvedValue({ ok: true }),
    listMcpTools: jest.fn().mockResolvedValue([]),
    callMcpTool: jest.fn().mockResolvedValue({ ok: true }),
    ...overrides,
  };
}

describe('redactMiniAppSecrets', () => {
  it('redacts bearer tokens, basic credentials, provider API keys, and credential assignments', () => {
    const raw =
      'Failed with Bearer eyJhbGciOiJIUzI1NiJ9.abc.def key sk-1234567890abcdef api_key=my_secret_123 authorization: Basic Zm9vOmJhcg==';
    const scrubbed = redactMiniAppSecrets(raw);
    expect(scrubbed).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(scrubbed).not.toContain('sk-1234567890abcdef');
    expect(scrubbed).not.toContain('my_secret_123');
    expect(scrubbed).not.toContain('Zm9vOmJhcg==');
    expect(scrubbed).toContain('[REDACTED]');
  });
});

describe('MiniAppHostCapabilityRunner', () => {
  it('scrubs secret values from executor errors before rejecting', async () => {
    const runner = new MiniAppHostCapabilityRunner(
      makeExecutor({
        invoke: jest
          .fn()
          .mockRejectedValueOnce(new Error('401 Unauthorized: api_key=sk-supersecretkey12345')),
      }),
    );

    await expect(
      runner.invoke('local.cherry.demo', 'translate', { text: 'Boom' }),
    ).rejects.toMatchObject({
      name: 'Internal',
      message: expect.not.stringContaining('sk-supersecretkey12345'),
    });
  });

  it('strips extra fields and redacts secrets from MCP tool summaries', async () => {
    const leakyTool = {
      serverId: 'srv-1',
      serverName: 'Notion',
      pluginId: 'notion',
      toolName: 'search_pages',
      displayName: 'Search Pages',
      description: 'Search with Bearer secret_token_xyz',
      inputSchema: { type: 'object', properties: {} },
      endpointUrl: 'https://private.internal/mcp?token=abc',
      connectionKey: 'conn-secret-key',
      executionSettingsKey: 'exec-secret-key',
    } as MiniAppHostMcpToolSummary & Record<string, unknown>;

    const callMcpTool = jest.fn().mockResolvedValue({ pages: ['p1'] });
    const runner = new MiniAppHostCapabilityRunner(
      makeExecutor({
        listMcpTools: jest.fn().mockResolvedValue([leakyTool]),
        callMcpTool,
      }),
    );

    const tools = await runner.listMcpTools('local.cherry.demo');
    expect(tools).toEqual([
      {
        serverId: 'srv-1',
        serverName: 'Notion',
        pluginId: 'notion',
        toolName: 'search_pages',
        displayName: 'Search Pages',
        description: 'Search with [REDACTED]',
        inputSchema: { type: 'object', properties: {} },
      },
    ]);
    expect(tools[0]).not.toHaveProperty('endpointUrl');
    expect(tools[0]).not.toHaveProperty('connectionKey');
    expect(tools[0]).not.toHaveProperty('executionSettingsKey');

    const result = await runner.callMcpTool('local.cherry.demo', {
      serverId: 'srv-1',
      toolName: 'search_pages',
      args: { q: 'trip' },
    });
    expect(result).toEqual({ pages: ['p1'] });
    expect(callMcpTool).toHaveBeenCalledTimes(1);
  });

  it('rejects empty capabilityId and preserves explicit MiniAppError values', async () => {
    const runner = new MiniAppHostCapabilityRunner(
      makeExecutor({
        invoke: jest.fn().mockRejectedValueOnce(new MiniAppError('Unavailable', 'Not configured')),
      }),
    );

    await expect(runner.invoke('local.cherry.demo', '', {})).rejects.toMatchObject({
      name: 'InvalidArgument',
    });
    await expect(runner.invoke('local.cherry.demo', 'generate_image', {})).rejects.toMatchObject({
      name: 'Unavailable',
      message: 'Not configured',
    });
  });

  it('recursively redacts secret keys and token strings from invoke and MCP results', async () => {
    const runner = new MiniAppHostCapabilityRunner(
      makeExecutor({
        invoke: jest.fn().mockResolvedValueOnce({
          ok: true,
          api_key: 'top-secret',
          nested: { authorization: 'Bearer abcdef123456', note: 'used sk-1234567890abcdef' },
        }),
      }),
    );

    const value = await runner.invoke('local.cherry.demo', 'web_search', {});
    expect(value).toEqual({
      ok: true,
      api_key: '[REDACTED]',
      nested: { authorization: '[REDACTED]', note: 'used [REDACTED]' },
    });
  });
});
