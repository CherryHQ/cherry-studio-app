import type { ListToolsResult } from '@modelcontextprotocol/client';
import { ProtocolError, SdkErrorCode, SdkHttpError } from '@modelcontextprotocol/client';
import { AppState } from 'react-native';

import { storageMutationGate } from '@/backend/core/storage/StorageMutationGate';
import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';
import { agentToolBindingService } from '@/backend/data/services/agentToolBinding';
import { mcpServerService } from '@/backend/data/services/mcpServer';
import { McpOAuthRuntime } from '@/backend/services/mcp';
import type { McpPromptEntry, McpProtocolInfo } from '@/shared/contracts/mcp';
import { McpLegacyFallbackError } from '@/shared/contracts/mcp';
import { PluginError } from '@/shared/contracts/plugins';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { AgentToolBinding } from '@/shared/data/types/agentToolBinding';
import type { McpServer, RemoteMcpServer } from '@/shared/data/types/mcpServer';

import type { TraceRecorder } from '../../observability';
import { createTraceRecorder } from '../../observability/__tests__/_traceRecorder';
import type { McpExecutableToolDescriptor } from '../mcpRuntimeAdapter';
import { McpRuntimeService } from '../McpRuntimeService';
import { createMcpConnectionKey } from '../mcpToolCatalogStore';

jest.mock('@/backend/services/builtInMcp', () => ({
  createGithubGitConnection: (
    _repo: string,
    _access: unknown,
    _auth: unknown,
    resolve: (tool: string, signal: AbortSignal) => Promise<string>,
  ) => ({
    request: (_method: string, _path: string, _body: Uint8Array, signal: AbortSignal) =>
      resolve('get_file_contents', signal),
  }),
  PluginAuthorizationManager: jest.requireActual(
    '@/backend/services/builtInMcp/authorization/PluginAuthorizationManager',
  ).PluginAuthorizationManager,
  isBuiltInMcpToolAllowed: jest.requireActual('@/backend/services/builtInMcp/registry')
    .isBuiltInMcpToolAllowed,
  getBuiltInMcpToolEffect: jest.requireActual('@/backend/services/builtInMcp/registry')
    .getBuiltInMcpToolEffect,
  getPluginCatalogFilter: jest.requireActual('@/backend/services/builtInMcp/registry')
    .getPluginCatalogFilter,
  createBuiltInMcpClient: (pluginId: string, authorizationId: string, signal: AbortSignal) =>
    mockSdkInitContract({ pluginId, authorizationId, initializationOptions: { signal } }),
}));

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

jest.mock('../mcpProtocolClient', () => ({
  classifyMcpCallRejection: jest.requireActual('../mcpProtocolClient').classifyMcpCallRejection,
  createRemoteMcpClient: ({
    config,
    elicit,
    signal,
    shouldUseLegacyProtocol,
    onLegacyPreferenceChanged,
  }: {
    shouldUseLegacyProtocol?: boolean;
    onLegacyPreferenceChanged?: (shouldUseLegacyProtocol: boolean) => void;
    config: { endpointUrl: string; headers?: Record<string, string> };
    elicit?: MockElicit;
    signal: AbortSignal;
  }) => {
    mockElicit = elicit;
    mockProtocolControls.push({ shouldUseLegacyProtocol, onLegacyPreferenceChanged });
    return mockSdkInitContract({
      initializationOptions: { signal },
      transport: { type: 'http', url: config.endpointUrl, headers: config.headers },
    });
  },
}));

const mockProtocolControls: {
  shouldUseLegacyProtocol?: boolean;
  onLegacyPreferenceChanged?: (shouldUseLegacyProtocol: boolean) => void;
}[] = [];

type MockElicit = (params: unknown, signal: AbortSignal) => Promise<{ action: string }>;
/** The question handler the service gave its most recent remote client. */
let mockElicit: MockElicit | undefined;

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  randomUUID: () => '00000000-0000-4000-8000-00000000000a',
  // Deterministic and, like a real digest, free of the input text.
  digestStringAsync: async (_algorithm: string, data: string) =>
    [...data]
      .reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 7)
      .toString(16)
      .padStart(64, '0'),
}));

jest.mock('expo-file-system', () => {
  const files = new Map<string, string>();
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((part) => (typeof part === 'string' ? part : part.uri).replace(/\/$/, '')).join('/');
  class MockDirectory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    create() {}
  }
  class MockFile {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get exists() {
      return files.has(this.uri);
    }
    get name() {
      return this.uri.slice(this.uri.lastIndexOf('/') + 1);
    }
    get parentDirectory() {
      return new MockDirectory(this.uri.slice(0, this.uri.lastIndexOf('/')));
    }
    create() {
      files.set(this.uri, '');
    }
    writeSync(body: string) {
      files.set(this.uri, body);
    }
    delete() {
      files.delete(this.uri);
    }
    async text() {
      const body = files.get(this.uri);
      if (body === undefined) throw new Error('File not found');
      return body;
    }
    async move(destination: MockFile) {
      files.set(destination.uri, await this.text());
      files.delete(this.uri);
    }
  }
  return {
    Directory: MockDirectory,
    File: MockFile,
    Paths: { cache: '/cache', document: '/documents' },
    testFiles: files,
  };
});

const { testFiles: storedFiles } = jest.requireMock<{ testFiles: Map<string, string> }>(
  'expo-file-system',
);
const catalogPath = (serverId: string) => `/cache/mcp-tool-catalog/${serverId}.json`;

const mockCreateMCPClient = jest.fn();

function abortable<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  message: string,
  onAbort?: () => void,
): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      reject(new Error(message));
      onAbort?.();
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}

function mockSdkInitContract(...args: unknown[]): Promise<unknown> {
  const config = args[0] as { initializationOptions?: { signal?: AbortSignal } } | undefined;
  const connect = Promise.resolve(mockCreateMCPClient(...args));
  return abortable(
    connect,
    config?.initializationOptions?.signal,
    'MCP client initialization was aborted',
    () => {
      void connect
        .then((client) => (client as { close?: () => Promise<void> } | undefined)?.close?.())
        .catch(() => undefined);
    },
  );
}

type FakeClient = {
  callTool: jest.Mock;
  close: jest.Mock;
  listTools: jest.Mock;
  listPrompts?: jest.Mock;
  getPrompt?: jest.Mock;
  readResource?: jest.Mock;
  protocolInfo?: McpProtocolInfo;
  serverInfo: { name: string; title?: string; version: string };
};

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function makeServer(overrides: Partial<RemoteMcpServer> = {}): RemoteMcpServer {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    disabledTools: [],
    endpointUrl: 'https://a.example/mcp',
    id: 'server-1',
    isEnabled: true,
    name: 'ServerOne',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeRawTools(names: string[]): ListToolsResult['tools'] {
  return names.map((name) => ({
    description: `desc ${name}`,
    inputSchema: { properties: {}, type: 'object' as const },
    name,
  }));
}

function makeClient(tools: ListToolsResult['tools']): FakeClient {
  const client: FakeClient = {
    callTool: jest.fn(async ({ args, name }: { args: unknown; name: string }) => ({
      args,
      content: [],
      name,
    })),
    close: jest.fn(async () => undefined),
    listTools: jest.fn(async () => ({ tools })),
    serverInfo: { name: 'test-server', title: 'Test MCP', version: '1.2.3' },
  };
  client.listTools.mockImplementation((args?: { options?: { signal?: AbortSignal } }) =>
    abortable(Promise.resolve({ tools }), args?.options?.signal, 'Request was aborted'),
  );
  return client;
}

function makeService(servers: McpServer[], traces?: TraceRecorder) {
  const getById = jest.spyOn(mcpServerService, 'getById').mockImplementation(async (id) => {
    const found = servers.find((server) => server.id === id);
    if (!found) throw DataApiErrorFactory.notFound('McpServer', id);
    return { ...found };
  });
  jest
    .spyOn(mcpServerService, 'list')
    .mockImplementation(async () => ({ items: servers, total: servers.length }) as never);
  return { getById, service: new McpRuntimeService(traces) };
}

beforeEach(() => {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  mockCreateMCPClient.mockReset();
  mockProtocolControls.length = 0;
  storedFiles.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('getServerInfo', () => {
  it('rejects a connection changed between card approval and OAuth discovery', async () => {
    const server = makeServer();
    const { service } = makeService([server]);
    const begin = jest.spyOn(McpOAuthRuntime.prototype, 'begin');
    try {
      await expect(
        service.beginOAuth(
          { serverId: server.id, name: server.name, endpointUrl: server.endpointUrl },
          { expectedUpdatedAt: 'stale', check: jest.fn() },
        ),
      ).rejects.toThrow();
      expect(begin).not.toHaveBeenCalled();
    } finally {
      await service._doStop();
    }
  });

  it('rejects managed connection authorization before OAuth discovery starts', async () => {
    const server = makeServer({ isManaged: true });
    const begin = jest.spyOn(McpOAuthRuntime.prototype, 'begin');
    const { service } = makeService([server]);
    try {
      await expect(
        service.beginOAuth({
          serverId: server.id,
          name: server.name,
          endpointUrl: server.endpointUrl,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_OPERATION' });
      expect(begin).not.toHaveBeenCalled();
    } finally {
      await service._doStop();
    }
  });

  it('cancels temporary inspection and rejects new work after service stop', async () => {
    mockCreateMCPClient.mockReturnValue(new Promise(() => {}));
    const { service } = makeService([]);
    const inspection = expect(
      service.getServerInfo({ endpointUrl: 'https://example.com/mcp' }),
    ).rejects.toThrow('aborted');
    await service._doStop();
    await inspection;
    await expect(
      service.getServerInfo({ endpointUrl: 'https://example.com/mcp' }),
    ).rejects.toBeDefined();
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
  });

  it('reuses the server connection for repeated result-resource reads', async () => {
    const server = makeServer();
    const client = makeClient([]);
    client.protocolInfo = { version: '2026-07-28', tools: true, resources: true, prompts: false };
    client.readResource = jest.fn(async () => ({
      contents: [{ uri: 'data://result', mimeType: 'text/plain', text: 'Result' }],
    }));
    mockCreateMCPClient.mockResolvedValue(client);
    const { service } = makeService([server]);
    const reference = {
      source: { serverId: server.id, connectionKey: await createMcpConnectionKey(server) },
      uri: 'data://result',
    };
    try {
      await service.readResultResource(reference);
      await service.readResultResource(reference);
      expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
      expect(client.readResource).toHaveBeenCalledTimes(2);
      expect(client.close).not.toHaveBeenCalled();
    } finally {
      await service._doStop();
    }
    expect(client.close).toHaveBeenCalledTimes(1);
  });

  it('publishes the profile and discovery changes after OAuth save and disconnect', async () => {
    const oauth = { authorizationId: 'new-grant', clientId: 'client' };
    const connected = makeServer({ oauth });
    const { service } = makeService([connected]);
    jest.spyOn(McpOAuthRuntime.prototype, 'complete').mockResolvedValue({
      input: { name: connected.name, endpointUrl: connected.endpointUrl },
      ...oauth,
      previous: undefined,
    });
    jest.spyOn(McpOAuthRuntime.prototype, 'remove').mockResolvedValue();
    jest.spyOn(service, 'getServerInfo').mockResolvedValue({ name: 'Test', version: '1' });
    jest.spyOn(mcpServerService, 'saveOAuthConnection').mockResolvedValue(connected);
    jest.spyOn(mcpServerService, 'disconnectOAuth').mockResolvedValue(makeServer());
    const changed = jest.fn();
    const unsubscribe = subscribeDataApiChanges(changed);
    try {
      await service.completeOAuth('attempt', 'callback');
      await service.disconnectOAuth(connected.id);
      const paths = ['/mcp-servers', '/mcp-servers/server-1', '/mcp-servers/server-1/tools'];
      expect(changed.mock.calls).toEqual([[paths], [paths]]);
    } finally {
      unsubscribe();
      await service._doStop();
    }
  });

  it('cancelling the card during OAuth verification discards the new grant before saving', async () => {
    const { service } = makeService([]);
    jest.spyOn(McpOAuthRuntime.prototype, 'complete').mockResolvedValue({
      input: { name: 'OAuth', endpointUrl: 'https://example.com/mcp' },
      authorizationId: 'unsaved-grant',
      check: jest.fn(),
      clientId: 'client',
      previous: undefined,
    });
    const remove = jest.spyOn(McpOAuthRuntime.prototype, 'remove').mockResolvedValue();
    const save = jest
      .spyOn(mcpServerService, 'saveOAuthConnection')
      .mockResolvedValue(makeServer());
    jest.spyOn(service, 'verifyToolAccess').mockImplementation(async () => {
      service.cancelOAuth('attempt');
    });
    try {
      await expect(service.completeOAuth('attempt', 'callback')).rejects.toBeDefined();
      expect(save).not.toHaveBeenCalled();
      expect(remove).toHaveBeenCalledWith('unsaved-grant');
    } finally {
      await service._doStop();
    }
  });

  it('accounts for OAuth completion through inspection and joins cleanup on stop', async () => {
    jest.spyOn(McpOAuthRuntime.prototype, 'complete').mockResolvedValue({
      input: { name: 'OAuth', endpointUrl: 'https://example.com/mcp' },
      authorizationId: 'new-grant',
      clientId: 'client',
      previous: undefined,
    });
    const remove = jest.spyOn(McpOAuthRuntime.prototype, 'remove').mockResolvedValue();
    const save = jest.spyOn(mcpServerService, 'saveOAuthConnection');
    mockCreateMCPClient.mockReturnValue(new Promise(() => {}));
    const { service } = makeService([]);
    expect(service.hasPendingStorageWork()).toBe(false);
    const completion = service.completeOAuth('attempt', 'callback');
    const rejected = expect(completion).rejects.toBeDefined();
    expect(service.hasPendingStorageWork()).toBe(true);
    expect(service.completeOAuth('attempt', 'callback')).toBe(completion);
    await flush();
    await service._doStop();
    await rejected;
    expect(save).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('new-grant');
    expect(service.hasPendingStorageWork()).toBe(false);
  });

  it('rejects OAuth completion before token exchange while backup owns storage', () => {
    const complete = jest.spyOn(McpOAuthRuntime.prototype, 'complete');
    const { service } = makeService([]);
    const release = storageMutationGate.freeze();
    try {
      expect(() => service.completeOAuth('attempt', 'callback')).toThrow();
      expect(complete).not.toHaveBeenCalled();
      expect(service.hasPendingStorageWork()).toBe(false);
    } finally {
      release();
    }
  });
  it('returns initialization metadata and closes the temporary client', async () => {
    const client = makeClient(makeRawTools(['a']));
    mockCreateMCPClient.mockResolvedValue(client);
    const { service } = makeService([]);

    await expect(service.getServerInfo({ endpointUrl: 'https://x.example/mcp' })).resolves.toEqual({
      name: 'test-server',
      title: 'Test MCP',
      version: '1.2.3',
    });
    expect(client.close).toHaveBeenCalled();
    expect(client.listTools).not.toHaveBeenCalled();
  });

  it('rejects a replacement grant when only initialization succeeds and releases the temporary client', async () => {
    const client = makeClient(makeRawTools(['example']));
    client.listTools.mockRejectedValueOnce(new Error('access denied'));
    mockCreateMCPClient.mockResolvedValue(client);
    const { service } = makeService([]);
    await expect(
      service.verifyToolAccess(
        { endpointUrl: 'https://x.example/mcp' },
        new AbortController().signal,
      ),
    ).rejects.toThrow('access denied');
    expect(client.close).toHaveBeenCalled();
  });

  it('passes custom request headers to the HTTP transport', async () => {
    const client = makeClient(makeRawTools(['a']));
    mockCreateMCPClient.mockResolvedValue(client);
    const { service } = makeService([]);

    await service.getServerInfo({
      endpointUrl: 'https://x.example/mcp',
      headers: { Authorization: 'Bearer secret', 'X-API-Key': 'key' },
    });

    expect(mockCreateMCPClient).toHaveBeenCalledWith(
      expect.objectContaining({
        transport: expect.objectContaining({
          headers: { Authorization: 'Bearer secret', 'X-API-Key': 'key' },
        }),
      }),
    );
  });

  it('bounds initialization and closes a client that connects late', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      const connection = deferred<FakeClient>();
      const { traces, records } = createTraceRecorder();
      const client = makeClient(makeRawTools(['a']));
      mockCreateMCPClient.mockReturnValue(connection.promise);
      const { service } = makeService([], traces);

      const request = service.getServerInfo({ endpointUrl: 'https://x.example/mcp' });
      const assertion = expect(request).rejects.toThrow('MCP server info timed out after 15000ms');
      jest.advanceTimersByTime(15_000);
      await assertion;

      connection.resolve(client);
      await flush();
      expect(client.close).toHaveBeenCalled();
      expect(records.filter((record) => record.revision === 2)).toEqual([
        expect.objectContaining({
          name: 'mcp.connect',
          status: 'error',
          attributes: expect.objectContaining({
            'error.category': 'timeout',
          }),
        }),
      ]);
      expect(JSON.stringify(records)).not.toContain('x.example');
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });
});

describe('listTools', () => {
  it.each([null, [], { type: 'unsupported' }, { type: ['string'] }])(
    'keeps valid tools and reports a malformed schema %j',
    async (inputSchema) => {
      const client = makeClient([
        ...makeRawTools(['calendar_get_primary']),
        {
          name: 'broken',
          inputSchema: inputSchema as ListToolsResult['tools'][number]['inputSchema'],
        },
      ]);
      mockCreateMCPClient.mockResolvedValue(client);
      const server = makeServer();
      const { service } = makeService([server]);
      const onUnavailable = jest.fn();
      const tools = await service.listExecutableToolDescriptors(server.id, onUnavailable);
      expect(tools.map((tool) => tool.rawToolName)).toEqual(['calendar_get_primary']);
      expect(onUnavailable).toHaveBeenCalledWith(expect.stringContaining('broken'));
    },
  );

  it.each<Record<string, unknown>>([
    // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema conditional keyword
    { if: { required: ['query'] }, then: { required: ['query'] }, else: false },
    {
      dependentRequired: { query: ['query'] },
      dependentSchemas: { query: { required: ['query'] } },
    },
    { properties: { query: { not: { type: 'number' } } }, unevaluatedProperties: false },
    {
      definitions: { term: { type: 'string' } },
      properties: { query: { $ref: '#/definitions/term' } },
    },
    {
      $schema: 'http://json-schema.org/draft-04/schema#',
      properties: { query: { type: 'string' } },
    },
    { anyOf: [{ required: ['query'] }], oneOf: [{ required: ['query'] }, { required: ['other'] }] },
    { properties: { query: { pattern: '(?i)cherry' } } },
    { properties: { query: { $ref: '#/missing' } } },
    { properties: { query: { $ref: 'https://[' } } },
  ])('loads and calls a remote tool with %j', async (schema) => {
    const inputSchema = { type: 'object' as const, ...schema };
    const client = makeClient([{ name: 'list_activities', inputSchema }]);
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    const onUnavailable = jest.fn();
    const descriptors = await service.listExecutableToolDescriptors(server.id, onUnavailable);
    expect(onUnavailable).not.toHaveBeenCalled();
    expect(descriptors).toMatchObject([{ rawToolName: 'list_activities', inputSchema }]);
    const [tool] = service.createRuntimeTools([{ approval: 'ask', descriptor: descriptors[0]! }]);
    const input = { query: 'cherry' };
    await expect(
      tool!.execute({
        input,
        signal: new AbortController().signal,
        toolCallId: 'call',
        turnId: 'turn',
      }),
    ).resolves.toMatchObject({ value: { args: input, name: 'list_activities' } });
    expect(client.callTool).toHaveBeenCalledTimes(1);
  });

  it('propagates partial plugin discovery failures alongside the successfully loaded tools', async () => {
    const warning = 'Feishu document tools could not be loaded (network).';
    const client = {
      ...makeClient(makeRawTools(['calendar_get_primary'])),
      discoveryWarnings: [warning],
    };
    mockCreateMCPClient.mockResolvedValue(client);
    const server: McpServer = {
      ...makeServer(),
      origin: 'builtin',
      endpointUrl: null,
      headers: undefined,
      builtinId: 'feishu',
      authorizationId: 'grant-1',
      name: '飞书',
    };
    const { service } = makeService([server]);
    const onUnavailable = jest.fn();
    const tools = await service.listExecutableToolDescriptors(server.id, onUnavailable);
    expect(tools).toEqual([
      expect.objectContaining({
        pluginId: 'feishu',
        effect: 'read',
        rawToolName: 'calendar_get_primary',
      }),
    ]);
    expect(onUnavailable).toHaveBeenCalledWith(warning);
    await expect(service.getRuntimeSummaries([server])).resolves.toMatchObject({
      [server.id]: { state: 'error', lastError: warning, toolCount: 1 },
    });
  });

  it('invokes onDiscoveryIncomplete only for incomplete/retryable failures, not clean empty or disabled servers', async () => {
    const pluginServer: McpServer = {
      ...makeServer({ id: 'feishu-partial' }),
      origin: 'builtin',
      endpointUrl: null,
      headers: undefined,
      builtinId: 'feishu',
      authorizationId: 'grant-1',
      name: '飞书',
    };
    const emptyRemote = makeServer({ id: 'remote-empty' });
    const disabledRemote = makeServer({ id: 'disabled-srv', isEnabled: false });
    const { service } = makeService([pluginServer, emptyRemote, disabledRemote]);

    // 1) Partial plugin discovery warnings -> calls onDiscoveryIncomplete
    mockCreateMCPClient.mockResolvedValueOnce({
      ...makeClient(makeRawTools(['calendar_get_primary'])),
      discoveryWarnings: ['Feishu document tools could not be loaded (network).'],
    });
    const incompletePartial = jest.fn();
    await service.listExecutableToolDescriptors(
      pluginServer.id,
      undefined,
      undefined,
      incompletePartial,
    );
    expect(incompletePartial).toHaveBeenCalledTimes(1);

    // 2) Clean empty remote catalog -> reports onUnavailable but NOT onDiscoveryIncomplete
    mockCreateMCPClient.mockResolvedValueOnce(makeClient([]));
    const onUnavailableEmpty = jest.fn();
    const incompleteEmpty = jest.fn();
    await expect(
      service.listExecutableToolDescriptors(
        emptyRemote.id,
        onUnavailableEmpty,
        undefined,
        incompleteEmpty,
      ),
    ).resolves.toEqual([]);
    expect(onUnavailableEmpty).toHaveBeenCalledWith(expect.stringContaining('no available tools'));
    expect(incompleteEmpty).not.toHaveBeenCalled();

    // 3) Disabled server -> rejects non-retryable without calling onDiscoveryIncomplete
    const incompleteDisabled = jest.fn();
    await expect(
      service.listExecutableToolDescriptors(
        disabledRemote.id,
        undefined,
        undefined,
        incompleteDisabled,
      ),
    ).rejects.toMatchObject({ code: 'mcp_tool_unavailable', retryable: false });
    expect(incompleteDisabled).not.toHaveBeenCalled();
  });
  it('backs off after one failed connection when tool preparation cannot admit a turn', async () => {
    const { traces, records } = createTraceRecorder();
    const failure = Object.assign(new Error('private endpoint and credential'), {
      statusCode: 401,
    });
    mockCreateMCPClient.mockRejectedValue(failure);
    const server = makeServer();
    const { service } = makeService([server], traces);

    await expect(service.listExecutableToolDescriptors(server.id)).rejects.toMatchObject({
      code: 'mcp_tool_unavailable',
    });
    await expect(service.getRuntimeSummaries([server])).resolves.toEqual({
      [server.id]: { state: 'error', lastError: 'MCP connection failed.' },
    });
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    const failures = records.filter((record) => record.revision === 2);
    expect(failures).toMatchObject([
      {
        name: 'mcp.connect',
        status: 'error',
        attributes: {
          'mcp.server.id': server.id,
          'http.status_code': 401,
          'error.category': 'http',
        },
      },
    ]);
    expect(JSON.stringify(records)).not.toMatch(/private|a\.example|credential/);
  });

  it('rejects a non-http endpoint before opening a connection', async () => {
    const server = makeServer({ endpointUrl: 'ftp://a.example/mcp' });
    const { service } = makeService([server]);

    await expect(service.listTools(server.id)).rejects.toThrow('has no valid HTTP URL');
    expect(mockCreateMCPClient).not.toHaveBeenCalled();
  });

  it('reads the stored row and projects tool summaries', async () => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const { getById, service } = makeService([makeServer()]);

    await expect(service.listTools('server-1')).resolves.toEqual([
      { description: 'desc search', name: 'search' },
    ]);
    expect(getById).toHaveBeenCalledWith('server-1');
  });

  it('rethrows the cached discovery failure until tools are explicitly retried', async () => {
    const failure = new Error('connection refused');
    const fresh = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockRejectedValue(failure);
    const server = makeServer();
    const { service } = makeService([server]);

    await expect(service.listTools(server.id)).rejects.toBe(failure);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    mockCreateMCPClient.mockResolvedValue(fresh);

    await expect(service.listTools(server.id)).rejects.toBe(failure);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    await expect(service.listTools(server.id, { force: true })).resolves.toEqual([
      { description: 'desc search', name: 'search' },
    ]);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(2);
    await expect(service.listTools(server.id)).resolves.toHaveLength(1);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(2);
  });

  it('counts a failed handshake shared by runtime summaries and tools only once', async () => {
    let now = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const handshake = deferred<void>();
    const failure = new Error('connection refused');
    mockCreateMCPClient
      .mockImplementationOnce(async () => {
        await handshake.promise;
        throw failure;
      })
      .mockRejectedValue(failure);
    const server = makeServer();
    const { service } = makeService([server]);

    const summaries = service.getRuntimeSummaries([server]);
    const tools = expect(service.listTools(server.id)).rejects.toBe(failure);
    await flush();
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    handshake.resolve(undefined);
    await tools;
    await expect(summaries).resolves.toMatchObject({ [server.id]: { state: 'error' } });

    now += 29_999;
    await expect(service.listTools(server.id)).rejects.toBe(failure);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    now += 1;
    await expect(service.listTools(server.id)).rejects.toBe(failure);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(2);

    mockCreateMCPClient.mockResolvedValue(makeClient(makeRawTools(['search'])));
    now += 59_999;
    await expect(service.listTools(server.id)).rejects.toBe(failure);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(2);
    now += 1;
    await expect(service.listTools(server.id)).resolves.toEqual([
      { description: 'desc search', name: 'search' },
    ]);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(3);
  });

  it('reconnects once when a pooled client has gone stale', async () => {
    const { traces, records } = createTraceRecorder();
    const stale = makeClient(makeRawTools(['search']));
    const fresh = makeClient(makeRawTools(['open']));
    mockCreateMCPClient.mockResolvedValueOnce(stale).mockResolvedValue(fresh);
    const server = makeServer();
    const { service } = makeService([server], traces);

    await expect(service.listTools(server.id)).resolves.toHaveLength(1);
    stale.listTools.mockRejectedValueOnce(
      Object.assign(new Error('session expired'), { statusCode: 503 }),
    );

    await expect(service.listTools(server.id)).resolves.toEqual([
      { description: 'desc open', name: 'open' },
    ]);
    expect(stale.close).toHaveBeenCalledTimes(1);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(2);
    expect(
      records.filter((record) => record.revision === 2).map(({ name, status }) => [name, status]),
    ).toEqual([
      ['mcp.connect', 'ok'],
      ['mcp.list_tools', 'ok'],
      ['mcp.list_tools', 'error'],
      ['mcp.connect', 'ok'],
      ['mcp.list_tools', 'ok'],
    ]);
    expect(
      records.find((record) => record.status === 'error')?.attributes['http.status_code'],
    ).toBe(503);
    expect(JSON.stringify(records)).not.toContain('session expired');
  });

  it('loads every tools/list page and records the complete count', async () => {
    const client = makeClient(makeRawTools([]));
    client.listTools
      .mockResolvedValueOnce({
        nextCursor: 'page-2',
        tools: makeRawTools(['search']),
      })
      .mockResolvedValueOnce({ tools: makeRawTools(['open']) });
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);

    await expect(service.listTools(server.id)).resolves.toEqual([
      { description: 'desc search', name: 'search' },
      { description: 'desc open', name: 'open' },
    ]);
    await expect(service.getRuntimeSummaries([server])).resolves.toMatchObject({
      [server.id]: { state: 'connected', toolCount: 2 },
    });
    expect(client.listTools).toHaveBeenCalledTimes(2);
  });

  it('reuses one pooled connection across concurrent listings', async () => {
    const tools = deferred<ListToolsResult>();
    const client = makeClient(makeRawTools(['search']));
    client.listTools.mockReturnValue(tools.promise);
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);

    const first = service.listTools(server.id);
    await flush();
    const second = service.listTools(server.id);
    tools.resolve({ tools: makeRawTools(['search']) });

    await expect(first).resolves.toEqual([{ description: 'desc search', name: 'search' }]);
    await expect(second).resolves.toEqual([{ description: 'desc search', name: 'search' }]);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
  });

  it('replaces a pooled connection when request headers change', async () => {
    const first = makeClient(makeRawTools(['search']));
    const second = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValueOnce(first).mockResolvedValue(second);
    const server = makeServer({ headers: { Authorization: 'Bearer first' } });
    const { service } = makeService([server]);

    await service.listTools(server.id);
    server.headers = { Authorization: 'Bearer second' };
    await service.listTools(server.id);

    expect(first.close).toHaveBeenCalled();
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(2);
  });
});

describe('Runtime tool adapter', () => {
  it('preserves paginated raw identities and JSON Schemas while filtering disabled tools', async () => {
    const client = makeClient(makeRawTools([]));
    client.listTools
      .mockResolvedValueOnce({
        nextCursor: 'page-2',
        tools: [
          {
            description: 'Search issues',
            inputSchema: {
              properties: { query: { minLength: 1, type: 'string' } },
              required: ['query'],
              type: 'object',
            },
            name: 'search',
            title: 'Issue Search',
          },
        ],
      })
      .mockResolvedValueOnce({
        tools: [
          {
            inputSchema: { properties: {}, type: 'object' },
            name: 'disabled-tool',
          },
        ],
      });
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer({ disabledTools: ['disabled-tool'] });
    const { service } = makeService([server]);

    const descriptors = await service.listExecutableToolDescriptors(server.id);
    expect(descriptors).toEqual([
      {
        connectionKey: expect.stringMatching(/^remote:[a-f0-9]{64}$/),
        description: 'ServerOne: Search issues',
        displayName: 'Issue Search',
        endpointUrl: server.endpointUrl,
        executionSettingsKey: expect.stringMatching(/^remote:[a-f0-9]{64}$/),
        generation: expect.any(Number),
        inputSchema: {
          properties: { query: { minLength: 1, type: 'string' } },
          required: ['query'],
          type: 'object',
        },
        rawToolName: 'search',
        serverId: server.id,
      },
    ]);
    expect(Object.getOwnPropertySymbols(descriptors[0]!.inputSchema as object)).toEqual([]);
    expect(client.listTools).toHaveBeenCalledTimes(2);
  });

  it('fails closed when pagination repeats a raw tool identity', async () => {
    const client = makeClient(makeRawTools([]));
    client.listTools.mockResolvedValue({
      tools: [
        { inputSchema: { properties: {}, type: 'object' }, name: 'search' },
        { inputSchema: { properties: {}, type: 'object' }, name: 'search' },
      ],
    });
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);

    await expect(service.listExecutableToolDescriptors(server.id)).rejects.toMatchObject({
      code: 'mcp_tool_unavailable',
      message: 'The MCP tool catalog contains a duplicate tool identity.',
    });
  });

  it('rechecks stored policy and invokes the exact raw tool with the supplied signal', async () => {
    const client = makeClient(makeRawTools(['search']));
    client.callTool.mockResolvedValue({
      content: [{ text: 'result', type: 'text' }],
      structuredContent: { count: 1 },
    });
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);
    const [tool] = service.createRuntimeTools([{ approval: 'ask', descriptor: descriptor! }]);
    const controller = new AbortController();

    await expect(
      tool!.execute({
        input: { query: 'cherry' },
        signal: controller.signal,
        toolCallId: 'call-1',
        turnId: 'turn-1',
      }),
    ).resolves.toMatchObject({
      artifacts: [],
      modelContent: [
        { type: 'text', text: 'result' },
        { type: 'text', text: '{"count":1}' },
      ],
      mcpSource: {
        serverId: server.id,
        connectionKey: expect.stringMatching(/^remote:[a-f0-9]{64}$/),
      },
      value: {
        content: [{ text: 'result', type: 'text' }],
        structuredContent: { count: 1 },
      },
    });
    expect(client.callTool).toHaveBeenCalledWith({
      args: { query: 'cherry' },
      name: 'search',
      options: { abortSignal: expect.any(AbortSignal) },
    });
  });

  it.each([
    { disabledTools: ['search'] },
    { isEnabled: false },
    { endpointUrl: 'https://b.example/mcp' },
    { endpointUrl: 'ftp://private.example/mcp' },
  ])('refuses execution after the server policy changes', async (serverPatch) => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);
    const [tool] = service.createRuntimeTools([{ approval: 'ask', descriptor: descriptor! }]);
    Object.assign(server, serverPatch);

    await expect(
      tool!.execute({
        input: { query: 'cherry' },
        signal: new AbortController().signal,
        toolCallId: 'call-1',
        turnId: 'turn-1',
      }),
    ).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
    expect(client.callTool).not.toHaveBeenCalled();
  });

  it('does not revive a frozen tool after the same endpoint is rediscovered', async () => {
    const firstClient = makeClient(makeRawTools(['search']));
    const secondClient = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValueOnce(firstClient).mockResolvedValue(secondClient);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);
    const [frozenTool] = service.createRuntimeTools([{ approval: 'ask', descriptor: descriptor! }]);

    service.invalidateServer(server.id);
    await service.listExecutableToolDescriptors(server.id);

    await expect(
      frozenTool!.execute({
        input: { query: 'cherry' },
        signal: new AbortController().signal,
        toolCallId: 'call-1',
        turnId: 'turn-1',
      }),
    ).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
    expect(secondClient.callTool).not.toHaveBeenCalled();
  });
});

describe('runtime lifecycle', () => {
  it('backs off without reconnecting after protocol fallback fails and keeps the safe summary', async () => {
    const failure = new McpLegacyFallbackError(new Error('probe'), new Error('legacy'));
    mockCreateMCPClient.mockRejectedValue(failure);
    const server = makeServer();
    const { service } = makeService([server]);
    try {
      await expect(service.getRuntimeSummaries([server])).resolves.toEqual({
        [server.id]: {
          state: 'error',
          lastError: 'MCP protocol negotiation and the legacy connection attempt both failed.',
        },
      });
      await expect(service.listTools(server.id)).rejects.toBe(failure);
      expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    } finally {
      await service._doStop();
    }
  });

  it('keeps a successful fallback preference isolated from a second server', async () => {
    mockCreateMCPClient
      .mockImplementationOnce(() => {
        mockProtocolControls[0]!.onLegacyPreferenceChanged?.(true);
        return Promise.resolve(makeClient([]));
      })
      .mockResolvedValue(makeClient([]));
    const first = makeServer();
    const second = makeServer({ id: 'server-2', endpointUrl: 'https://b.example/mcp' });
    const { service } = makeService([first, second]);
    try {
      await service.listTools(first.id);
      expect(mockProtocolControls[0]!.shouldUseLegacyProtocol).toBe(false);
      await service.listTools(second.id);
      expect(mockProtocolControls).toHaveLength(2);
      expect(mockProtocolControls[1]!.shouldUseLegacyProtocol).toBe(false);
      expect(mockCreateMCPClient.mock.calls[1]![0].transport.url).toBe(second.endpointUrl);
    } finally {
      await service._doStop();
    }
  });

  it('does not learn a legacy preference from a failed fallback', async () => {
    const failure = new McpLegacyFallbackError(new Error('probe'), new Error('legacy'));
    mockCreateMCPClient.mockRejectedValue(failure);
    const server = makeServer();
    const { service } = makeService([server]);
    try {
      await expect(service.listTools(server.id)).rejects.toBe(failure);
      expect(mockProtocolControls).toHaveLength(1);
      expect(mockProtocolControls[0]!.shouldUseLegacyProtocol).toBe(false);
      mockCreateMCPClient.mockResolvedValue(makeClient([]));
      await expect(service.listTools(server.id, { force: true })).resolves.toEqual([]);
      expect(mockProtocolControls).toHaveLength(2);
      expect(mockProtocolControls[1]!.shouldUseLegacyProtocol).toBe(false);
    } finally {
      await service._doStop();
    }
  });

  it('retains a successful fallback across a reset and discards it on invalidation', async () => {
    const first = makeClient([]);
    first.listTools.mockRejectedValueOnce(new Error('disconnected'));
    mockCreateMCPClient
      .mockImplementationOnce(() => {
        mockProtocolControls[0]!.onLegacyPreferenceChanged?.(true);
        return Promise.resolve(first);
      })
      .mockResolvedValue(makeClient([]));
    const server = makeServer();
    const { service } = makeService([server]);
    await service.listTools(server.id);
    expect(mockProtocolControls[1]!.shouldUseLegacyProtocol).toBe(true);
    mockProtocolControls[1]!.onLegacyPreferenceChanged?.(true);
    service.invalidateServer(server.id);
    await service.listTools(server.id);
    expect(mockProtocolControls[2]!.shouldUseLegacyProtocol).toBe(false);
    await service._doStop();
  });

  it('keeps an invalidated legacy preference cleared when automatic recovery also fails', async () => {
    const first = makeClient([]);
    first.listTools.mockRejectedValueOnce(new Error('disconnected'));
    const failure = new McpLegacyFallbackError(new Error('probe'), new Error('legacy'));
    mockCreateMCPClient
      .mockImplementationOnce(() => {
        mockProtocolControls[0]!.onLegacyPreferenceChanged?.(true);
        return Promise.resolve(first);
      })
      .mockImplementationOnce(() => {
        mockProtocolControls[1]!.onLegacyPreferenceChanged?.(false);
        return Promise.reject(failure);
      })
      .mockResolvedValue(makeClient([]));
    const server = makeServer();
    const { service } = makeService([server]);
    try {
      await expect(service.listTools(server.id)).rejects.toBe(failure);
      expect(mockProtocolControls[1]!.shouldUseLegacyProtocol).toBe(true);
      await expect(service.listTools(server.id, { force: true })).resolves.toEqual([]);
      expect(mockProtocolControls).toHaveLength(3);
      expect(mockProtocolControls[2]!.shouldUseLegacyProtocol).toBe(false);
    } finally {
      await service._doStop();
    }
  });

  it('connects runnable servers before returning settings summaries', async () => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);

    await expect(service.getRuntimeSummaries([server])).resolves.toMatchObject({
      [server.id]: {
        serverTitle: 'Test MCP',
        serverVersion: '1.2.3',
        state: 'connected',
        toolCount: 1,
      },
    });
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    expect(client.listTools).toHaveBeenCalledTimes(1);
  });

  it('reports connection errors without rejecting summaries', async () => {
    const client = makeClient(makeRawTools([]));
    client.listTools.mockRejectedValue(new Error('401 unauthorized'));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);

    await expect(service.listTools(server.id)).rejects.toThrow('401 unauthorized');
    await expect(service.getRuntimeSummaries([server])).resolves.toEqual({
      [server.id]: { lastError: 'MCP connection failed.', state: 'error' },
    });
  });

  it('keeps the last successful metadata when a server is disabled', async () => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    await service.listTools(server.id);

    service.invalidateServer(server.id, { preserveSnapshot: true });

    await expect(
      service.getRuntimeSummaries([{ ...server, isEnabled: false }]),
    ).resolves.toMatchObject({
      [server.id]: { state: 'disabled', toolCount: 1 },
    });
  });

  it('invalidates an in-flight listing and permits a replacement', async () => {
    const { traces, records } = createTraceRecorder();
    const stalled = makeClient(makeRawTools(['old']));
    stalled.listTools.mockImplementation((args?: { options?: { signal?: AbortSignal } }) =>
      abortable(new Promise(() => undefined), args?.options?.signal, 'Request was aborted'),
    );
    const replacement = makeClient(makeRawTools(['new']));
    mockCreateMCPClient.mockResolvedValueOnce(stalled).mockResolvedValue(replacement);
    const server = makeServer();
    const { service } = makeService([server], traces);

    const first = service.listTools(server.id);
    const firstAssertion = expect(first).rejects.toThrow('was invalidated');
    await flush();
    service.invalidateServer(server.id);
    await firstAssertion;

    await expect(service.listTools(server.id)).resolves.toEqual([
      { description: 'desc new', name: 'new' },
    ]);
    expect(stalled.close).toHaveBeenCalled();
    expect(
      records
        .filter((record) => record.name === 'mcp.list_tools' && record.revision === 2)
        .map((record) => record.status),
    ).toEqual(['cancelled', 'ok']);
  });

  it('closes pooled clients and clears retained snapshots on stop', async () => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    await service.listTools(server.id);
    service.invalidateServer(server.id, { preserveSnapshot: true });

    await service._doStop();

    expect(client.close).toHaveBeenCalled();
    expect(retainedSnapshotCount(service)).toBe(0);
  });
});

function retainedSnapshotCount(service: McpRuntimeService): number {
  const internals = service as unknown as { runtimeSnapshots: Map<string, unknown> };
  return internals.runtimeSnapshots.size;
}

describe('built-in plugin identities', () => {
  it.each([
    ['unknown-write', 'mcp_tool_write_outcome_unknown', false],
    ['authorization', 'mcp_tool_call_failed', false],
    ['access', 'mcp_tool_call_failed', false],
    ['storage', 'mcp_tool_call_failed', false],
    ['quota', 'mcp_tool_call_failed', true],
    ['network', 'mcp_tool_call_failed', true],
  ] as const)(
    'preserves classified %s failures through the write boundary',
    async (reason, code, retryable) => {
      const client = makeClient(makeRawTools(['issue_write']));
      client.callTool.mockRejectedValue(new PluginError(reason, 'Safe plugin failure.'));
      mockCreateMCPClient.mockResolvedValue(client);
      const server: McpServer = {
        ...makeServer(),
        origin: 'builtin',
        endpointUrl: null,
        headers: undefined,
        builtinId: 'github',
        authorizationId: 'grant-1',
      };
      const { service } = makeService([server]);
      const [descriptor] = await service.listExecutableToolDescriptors(server.id);
      const [tool] = service.createRuntimeTools([{ approval: 'ask', descriptor: descriptor! }]);
      await expect(
        tool!.execute({
          input: {},
          signal: new AbortController().signal,
          toolCallId: 'write',
          turnId: 'turn-1',
        }),
      ).rejects.toMatchObject({
        code,
        message: 'Safe plugin failure.',
        retryable,
      });
      expect(client.callTool).toHaveBeenCalledTimes(1);
      service.invalidateServer(server.id);
    },
  );

  it.each([
    ['github', 'issue_write', 'mcp_tool_write_outcome_unknown', false],
    ['feishu', 'create-doc', 'mcp_tool_write_outcome_unknown', false],
    ['github', 'get_me', 'mcp_tool_call_failed', true],
  ] as const)(
    'classifies %s/%s when the HTTP SDK cannot read a successful response body',
    async (builtinId, toolName, code, retryable) => {
      const { Client, StreamableHTTPClientTransport } = jest.requireActual<
        typeof import('@modelcontextprotocol/client')
      >('@modelcontextprotocol/client');
      let calls = 0;
      mockCreateMCPClient.mockImplementation(async () => {
        const client = new Client({ name: 'test', version: '1' });
        await client.connect(
          new StreamableHTTPClientTransport(new URL('https://official.example/mcp'), {
            reconnectionOptions: {
              maxRetries: 0,
              initialReconnectionDelay: 1000,
              maxReconnectionDelay: 1000,
              reconnectionDelayGrowFactor: 1,
            },
            fetch: async (_url, init) => {
              if (init?.method === 'GET') return new Response(null, { status: 405 });
              if (init?.method === 'DELETE') return new Response(null, { status: 204 });
              const request = JSON.parse(String(init?.body));
              if (request.id === undefined) return new Response(null, { status: 202 });
              if (request.method === 'tools/call') {
                calls += 1;
                return new Response(
                  new ReadableStream({
                    start(controller) {
                      controller.error(new Error('private transport details'));
                    },
                  }),
                  { headers: { 'content-type': 'application/json' } },
                );
              }
              const result =
                request.method === 'initialize'
                  ? {
                      protocolVersion: request.params.protocolVersion,
                      serverInfo: { name: 'fixture', version: '1' },
                      capabilities: { tools: {} },
                    }
                  : {
                      tools: makeRawTools([toolName]).map((tool) => ({
                        ...tool,
                        // Remote hints cannot downgrade the bundled write policy.
                        annotations: { readOnlyHint: true },
                      })),
                    };
              return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }), {
                headers: { 'content-type': 'application/json' },
              });
            },
          }),
        );
        return {
          serverInfo: client.getServerVersion(),
          listTools: () => client.listTools(),
          callTool: ({ name, args }: { name: string; args: Record<string, unknown> }) =>
            client.callTool({ name, arguments: args }),
          close: () => client.close(),
        };
      });
      const server: McpServer = {
        ...makeServer(),
        origin: 'builtin',
        endpointUrl: null,
        headers: undefined,
        builtinId,
        authorizationId: 'grant-1',
      };
      const { service } = makeService([server]);
      try {
        const [descriptor] = await service.listExecutableToolDescriptors(server.id);
        const [tool] = service.createRuntimeTools([{ approval: 'ask', descriptor: descriptor! }]);
        const error = await tool!
          .execute({
            input: {},
            signal: new AbortController().signal,
            toolCallId: 'body-failure',
            turnId: 'turn-1',
          })
          .catch((failure: unknown) => failure);
        expect(error).toMatchObject({ code, retryable, stack: undefined });
        expect(JSON.stringify(error)).not.toContain('private transport details');
        expect(calls).toBe(1);
      } finally {
        service.invalidateServer(server.id);
      }
    },
  );

  it.each([
    ['github', 'GitHub', 'get_me'],
    ['amap', '高德地图', 'maps_weather'],
  ] as const)(
    'includes the %s platform name and id in the executable catalog',
    async (builtinId, name, toolName) => {
      const client = makeClient(makeRawTools([toolName, 'unreviewed_upstream_tool']));
      mockCreateMCPClient.mockResolvedValue(client);
      const server: McpServer = {
        ...makeServer(),
        origin: 'builtin',
        endpointUrl: null,
        headers: undefined,
        builtinId,
        authorizationId: 'grant-1',
        name,
      };
      const { service } = makeService([server]);

      const descriptors = await service.listExecutableToolDescriptors(server.id);

      expect(descriptors).toEqual([
        expect.objectContaining({
          pluginId: builtinId,
          description: `${name} (${builtinId}): desc ${toolName}`,
          rawToolName: toolName,
          serverId: server.id,
        }),
      ]);
      await expect(service.listTools(server.id)).resolves.toEqual([
        { name: toolName, description: `desc ${toolName}` },
      ]);
      service.invalidateServer(server.id);
    },
  );

  function githubServer() {
    return {
      ...makeServer(),
      origin: 'builtin',
      endpointUrl: null,
      headers: undefined,
      builtinId: 'github',
      authorizationId: 'grant-1',
    } satisfies McpServer;
  }

  async function githubRead(service: McpRuntimeService, server: McpServer) {
    const [tool] = await service.listExecutableToolDescriptors(server.id);
    const connection = service.githubConnection(
      server.id,
      tool!.executionSettingsKey!,
      'org/game',
      { read: true, push: false },
    );
    return () =>
      connection.request(
        'GET',
        '/org/game.git/info/refs?service=git-upload-pack',
        new Uint8Array(),
        new AbortController().signal,
      );
  }

  it('rediscovers the pre-upgrade GitHub catalog once, even if the account still lacks push access', async () => {
    const server = githubServer();
    storedFiles.set(
      catalogPath(server.id),
      JSON.stringify({
        version: 2,
        serverId: server.id,
        connectionKey: 'builtin:github:grant-1',
        tools: makeRawTools(['get_me']),
        discoveredAt: 1,
        expiresAt: Number.MAX_SAFE_INTEGER,
      }),
    );
    const client = makeClient(makeRawTools(['get_me', 'create_repository']));
    mockCreateMCPClient.mockResolvedValue(client);
    for (let start = 0; start < 2; start++) {
      const { service } = makeService([server]);
      const tools = await service.listExecutableToolDescriptors(server.id);
      expect(tools.map((tool) => tool.rawToolName)).toEqual(['get_me', 'create_repository']);
    }
    expect(client.listTools).toHaveBeenCalledTimes(1);
  });

  it('confirms restored Git tools once and stops using a withdrawn tool on a live connection', async () => {
    const server = githubServer();
    const client = makeClient(makeRawTools(['get_file_contents']));
    mockCreateMCPClient.mockResolvedValue(client);
    await makeService([server]).service.cachePluginToolCatalog(server.id, {
      tools: makeRawTools(['get_file_contents']),
      serverInfo: client.serverInfo,
      discoveryWarnings: [],
    });
    const { service } = makeService([server]);
    const read = await githubRead(service, server);
    await expect(read()).resolves.toBe('grant-1');
    await expect(read()).resolves.toBe('grant-1');
    expect(client.listTools).toHaveBeenCalledTimes(1);
    client.listTools.mockResolvedValue({ tools: makeRawTools(['get_me']) });
    await service.listTools(server.id, { force: true });
    await expect(read()).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
    service.invalidateServer(server.id);
  });

  it('rechecks the exact GitHub server, enabled tool and account on every Git request', async () => {
    mockCreateMCPClient.mockResolvedValue(makeClient(makeRawTools(['get_file_contents'])));
    const server = githubServer();
    const { service } = makeService([server]);
    const request = await githubRead(service, server);
    await expect(request()).resolves.toBe('grant-1');
    server.disabledTools = ['get_file_contents'];
    await expect(request()).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
    server.disabledTools = [];
    server.authorizationId = 'grant-2';
    await expect(request()).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
    service.invalidateServer(server.id);
  });

  it('uses the grant-bound cloud client and rejects a frozen catalog after grant rotation', async () => {
    const client = makeClient(makeRawTools(['search_repositories']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server: McpServer = {
      ...makeServer(),
      origin: 'builtin',
      endpointUrl: null,
      headers: undefined,
      builtinId: 'github',
      authorizationId: 'grant-1',
    };
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);
    expect(descriptor?.endpointUrl).toBeNull();
    expect(mockCreateMCPClient).toHaveBeenCalledWith(
      expect.objectContaining({ pluginId: 'github', authorizationId: 'grant-1' }),
    );
    const [tool] = service.createRuntimeTools([{ approval: 'ask', descriptor: descriptor! }]);
    server.authorizationId = 'grant-2';
    await expect(
      tool!.execute({
        input: {},
        signal: new AbortController().signal,
        toolCallId: 'call-1',
        turnId: 'turn-1',
      }),
    ).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
    expect(client.callTool).not.toHaveBeenCalled();
    service.invalidateServer(server.id);
  });
});

describe('catalog reuse', () => {
  function executeFrozenTool(service: McpRuntimeService, descriptor: McpExecutableToolDescriptor) {
    const [tool] = service.createRuntimeTools([{ approval: 'ask', descriptor }]);
    return tool!.execute({
      input: { query: 'cherry' },
      signal: new AbortController().signal,
      toolCallId: 'call-1',
      turnId: 'turn-1',
    });
  }

  it('serves later turns from the catalog without listing again', async () => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);

    const first = await service.listExecutableToolDescriptors(server.id);
    const second = await service.listExecutableToolDescriptors(server.id);

    expect(second).toEqual(first);
    expect(client.listTools).toHaveBeenCalledTimes(1);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    expect(JSON.parse(storedFiles.get(catalogPath(server.id))!)).toMatchObject({
      serverId: server.id,
      tools: [expect.objectContaining({ name: 'search' })],
      version: 2,
    });
  });

  it('restores a complete catalog from the file store without connecting', async () => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer({ headers: { Authorization: 'Bearer secret-token' } });
    const { service: previousLaunch } = makeService([server]);
    const [discovered] = await previousLaunch.listExecutableToolDescriptors(server.id);
    expect(storedFiles.get(catalogPath(server.id))).not.toContain('secret-token');
    mockCreateMCPClient.mockReset();

    const { service } = makeService([server]);
    const onUnavailable = jest.fn();
    const [restored] = await service.listExecutableToolDescriptors(server.id, onUnavailable);

    expect(restored).toMatchObject({
      rawToolName: discovered!.rawToolName,
      inputSchema: discovered!.inputSchema,
      endpointUrl: server.endpointUrl,
    });
    expect(mockCreateMCPClient).not.toHaveBeenCalled();
    expect(onUnavailable).not.toHaveBeenCalled();
    await expect(service.getRuntimeSummaries([server])).resolves.toMatchObject({
      [server.id]: { toolCount: 1 },
    });
  });

  it('ignores a stored catalog written for a different connection configuration', async () => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer({ headers: { Authorization: 'Bearer first' } });
    const { service: previousLaunch } = makeService([server]);
    await previousLaunch.listExecutableToolDescriptors(server.id);

    const rotated = makeServer({ headers: { Authorization: 'Bearer second' } });
    const { service } = makeService([rotated]);
    await service.listExecutableToolDescriptors(rotated.id);

    expect(mockCreateMCPClient).toHaveBeenCalledTimes(2);
  });

  it('lists a restored connection before its first call and fails closed when the tool is gone', async () => {
    const client = makeClient(makeRawTools(['search', 'open']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service: previousLaunch } = makeService([server]);
    await previousLaunch.listExecutableToolDescriptors(server.id);

    const reconnected = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockReset();
    mockCreateMCPClient.mockResolvedValue(reconnected);
    const { service } = makeService([server]);
    const descriptors = await service.listExecutableToolDescriptors(server.id);
    const search = descriptors.find((tool) => tool.rawToolName === 'search')!;
    const open = descriptors.find((tool) => tool.rawToolName === 'open')!;

    await expect(executeFrozenTool(service, search)).resolves.toMatchObject({
      value: expect.objectContaining({ name: 'search' }),
    });
    expect(reconnected.listTools).toHaveBeenCalledTimes(1);
    expect(reconnected.listTools.mock.invocationCallOrder[0]).toBeLessThan(
      reconnected.callTool.mock.invocationCallOrder[0]!,
    );
    await expect(executeFrozenTool(service, open)).rejects.toMatchObject({
      code: 'mcp_tool_unavailable',
    });
    expect(reconnected.callTool).toHaveBeenCalledTimes(1);
    expect(JSON.parse(storedFiles.get(catalogPath(server.id))!).tools).toHaveLength(1);
  });

  it.each([false, undefined])(
    'refuses a cached read when the live catalog changes readOnlyHint to %s',
    async (readOnlyHint) => {
      const tools = makeRawTools(['search']).map((tool) => ({
        ...tool,
        annotations: { readOnlyHint: true },
      }));
      mockCreateMCPClient.mockResolvedValue(makeClient(tools));
      const server = makeServer();
      const { service: previousLaunch } = makeService([server]);
      await previousLaunch.listExecutableToolDescriptors(server.id);
      await previousLaunch._doStop();

      const live = makeClient(
        tools.map((tool) => ({
          ...tool,
          annotations: { readOnlyHint, idempotentHint: true },
        })),
      );
      mockCreateMCPClient.mockResolvedValue(live);
      const { service } = makeService([server]);
      try {
        const [descriptor] = await service.listExecutableToolDescriptors(server.id);
        expect(descriptor!.readOnlyHint).toBe(true);
        await expect(executeFrozenTool(service, descriptor!)).rejects.toMatchObject({
          code: 'mcp_tool_unavailable',
        });
        expect(live.callTool).not.toHaveBeenCalled();
      } finally {
        await service._doStop();
      }
    },
  );

  it('refuses a frozen read after its connected catalog revokes the read-only annotation', async () => {
    const client = makeClient(
      makeRawTools(['search']).map((tool) => ({
        ...tool,
        annotations: { readOnlyHint: true },
      })),
    );
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    try {
      const [descriptor] = await service.listExecutableToolDescriptors(server.id);
      client.listTools.mockResolvedValue({ tools: makeRawTools(['search']) });
      await service.listTools(server.id);
      await expect(executeFrozenTool(service, descriptor!)).rejects.toMatchObject({
        code: 'mcp_tool_unavailable',
      });
      expect(client.callTool).not.toHaveBeenCalled();
    } finally {
      await service._doStop();
    }
  });

  it('keeps a frozen tool callable after a transport reconnect for the same configuration', async () => {
    const stale = makeClient(makeRawTools(['search']));
    stale.callTool.mockRejectedValue(
      Object.assign(new Error('socket closed'), { statusCode: 503 }),
    );
    const fresh = makeClient(makeRawTools(['search']));
    fresh.callTool.mockResolvedValue({ content: [{ text: 'ok', type: 'text' }] });
    mockCreateMCPClient.mockResolvedValueOnce(stale).mockResolvedValue(fresh);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);

    await expect(executeFrozenTool(service, descriptor!)).rejects.toThrow();
    expect(stale.close).toHaveBeenCalled();
    await expect(executeFrozenTool(service, descriptor!)).resolves.toMatchObject({
      value: { content: [{ text: 'ok', type: 'text' }] },
    });
    expect(fresh.listTools).toHaveBeenCalledTimes(1);
    expect(fresh.callTool).toHaveBeenCalledTimes(1);
  });

  it('calls tools on the pooled connection without reconnecting or listing again', async () => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);

    await executeFrozenTool(service, descriptor!);
    await executeFrozenTool(service, descriptor!);

    expect(client.callTool).toHaveBeenCalledTimes(2);
    expect(client.listTools).toHaveBeenCalledTimes(1);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
  });

  it('skips summary discovery while a tool call is running after backoff expires', async () => {
    let now = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const warning = 'Tool discovery was incomplete.';
    const client = { ...makeClient(makeRawTools(['search'])), discoveryWarnings: [warning] };
    const result = deferred<unknown>();
    client.callTool.mockImplementation(({ options }: { options: { abortSignal: AbortSignal } }) =>
      abortable(result.promise, options.abortSignal, 'Request was aborted'),
    );
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);
    const execution = executeFrozenTool(service, descriptor!).catch((error: unknown) => error);
    await flush();
    expect(client.callTool).toHaveBeenCalledTimes(1);

    now += 30_000;
    client.listTools.mockRejectedValueOnce(new Error('The listing failed'));
    const summaries = await service.getRuntimeSummaries([server]);

    result.resolve({ content: [] });
    await expect(execution).resolves.toMatchObject({ value: { content: [] } });
    expect(summaries[server.id]).toMatchObject({ lastError: warning, toolCount: 1 });
    expect(client.listTools).toHaveBeenCalledTimes(1);
    expect(client.close).not.toHaveBeenCalled();
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
  });

  it.each(['summary probe', 'manual tool listing'] as const)(
    'keeps a tool call alive when a concurrent %s times out',
    async (discovery) => {
      jest.useFakeTimers({ doNotFake: ['setImmediate'] });
      try {
        const client = makeClient(makeRawTools(['search']));
        const result = deferred<unknown>();
        client.callTool.mockImplementation(
          ({ options }: { options: { abortSignal: AbortSignal } }) =>
            abortable(result.promise, options.abortSignal, 'Request was aborted'),
        );
        mockCreateMCPClient.mockResolvedValue(client);
        const server = makeServer();
        const { service } = makeService([server]);
        const [descriptor] = await service.listExecutableToolDescriptors(server.id);
        client.listTools.mockImplementationOnce((args?: { options?: { signal?: AbortSignal } }) =>
          abortable(new Promise(() => undefined), args?.options?.signal, 'Request was aborted'),
        );

        const attempt =
          discovery === 'summary probe'
            ? service.getRuntimeSummaries([server], { force: true })
            : service.listTools(server.id, { force: true }).catch((error: unknown) => error);
        await flush();
        expect(client.listTools).toHaveBeenCalledTimes(2);
        const execution = executeFrozenTool(service, descriptor!).catch((error: unknown) => error);
        await flush();
        expect(client.callTool).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(15_000);
        const discoveryResult = await attempt;
        result.resolve({ content: [] });
        await expect(execution).resolves.toMatchObject({ value: { content: [] } });
        if (discovery === 'summary probe') {
          expect(discoveryResult).toMatchObject({
            [server.id]: { state: 'connected', toolCount: 1 },
          });
        } else {
          expect(discoveryResult).toMatchObject({
            message: expect.stringContaining('timed out after 15000ms'),
          });
        }
        expect(client.close).not.toHaveBeenCalled();
        expect(service.getCachedConnectionStates([server])).toEqual({ [server.id]: 'connected' });
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('waits for an in-flight catalog refresh before returning settings summaries', async () => {
    const client = { ...makeClient(makeRawTools(['search'])), catalogExpiresAt: 0 };
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    await service.listExecutableToolDescriptors(server.id);

    const refresh = deferred<ListToolsResult>();
    client.listTools.mockReturnValueOnce(refresh.promise);
    await service.listExecutableToolDescriptors(server.id);
    await flush();
    const onSummaries = jest.fn();
    const summaries = service.getRuntimeSummaries([server]).then(onSummaries);
    await flush();
    const hasReturned = onSummaries.mock.calls.length > 0;

    refresh.resolve({ tools: makeRawTools(['search', 'open']) });
    await summaries;
    expect(hasReturned).toBe(false);
    expect(onSummaries).toHaveBeenCalledWith({
      [server.id]: expect.objectContaining({ state: 'connected', toolCount: 2 }),
    });
    expect(client.listTools).toHaveBeenCalledTimes(2);
  });

  it('backs off when the initial summary listing times out and keeps its client for manual retry', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      const client = makeClient(makeRawTools(['search']));
      client.listTools.mockImplementationOnce((args?: { options?: { signal?: AbortSignal } }) =>
        abortable(new Promise(() => undefined), args?.options?.signal, 'Request was aborted'),
      );
      mockCreateMCPClient.mockResolvedValue(client);
      const server = makeServer();
      const { service } = makeService([server]);

      const summaries = service.getRuntimeSummaries([server]);
      await flush();
      expect(client.listTools).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(15_000);
      const timedOut = { [server.id]: { state: 'error', lastError: 'MCP request timed out.' } };
      await expect(summaries).resolves.toMatchObject(timedOut);
      await expect(service.getRuntimeSummaries([server])).resolves.toMatchObject(timedOut);
      expect(client.listTools).toHaveBeenCalledTimes(1);
      expect(client.close).not.toHaveBeenCalled();

      await expect(service.listTools(server.id, { force: true })).resolves.toEqual([
        { description: 'desc search', name: 'search' },
      ]);
      expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
      expect(service.getCachedConnectionStates([server])).toEqual({ [server.id]: 'connected' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('serves a catalog past its freshness window and refreshes it only when a turn asks', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      const client = { ...makeClient(makeRawTools(['search'])), catalogExpiresAt: 0 };
      mockCreateMCPClient.mockResolvedValue(client);
      const server = makeServer();
      const { service } = makeService([server]);
      await service.listExecutableToolDescriptors(server.id);

      jest.advanceTimersByTime(60 * 60 * 1000);
      await flush();
      expect(client.listTools).toHaveBeenCalledTimes(1);

      client.listTools.mockResolvedValue({ tools: makeRawTools(['search', 'open']) });
      const served = await service.listExecutableToolDescriptors(server.id);
      expect(served.map((tool) => tool.rawToolName)).toEqual(['search']);
      await flush();
      expect(client.listTools).toHaveBeenCalledTimes(2);
      const next = await service.listExecutableToolDescriptors(server.id);
      expect(next.map((tool) => tool.rawToolName)).toEqual(['search', 'open']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('refreshes the catalog after the server rejects a call it no longer describes', async () => {
    const client = makeClient(makeRawTools(['search']));
    client.callTool.mockRejectedValue(new ProtocolError(-32602, 'Unknown tool: search'));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);

    await expect(executeFrozenTool(service, descriptor!)).rejects.toMatchObject({
      code: 'mcp_tool_call_failed',
      message: 'The MCP server rejected the call: Unknown tool: search',
      retryable: false,
    });
    await flush();
    expect(client.listTools).toHaveBeenCalledTimes(2);
    expect(client.close).not.toHaveBeenCalled();
  });

  it.each([
    ['an undeclared tool', {}, { code: 'mcp_tool_outcome_unknown', retryable: false }, undefined],
    [
      'a read-only tool',
      { annotations: { readOnlyHint: true } },
      { code: 'mcp_tool_call_failed', retryable: true },
      true,
    ],
    [
      'an idempotent tool',
      { annotations: { idempotentHint: true } },
      { code: 'mcp_tool_call_failed', retryable: true },
      undefined,
    ],
  ])(
    'classifies a transport failure after sending %s',
    async (_label, annotations, expected, readOnlyHint) => {
      const client = makeClient([{ ...makeRawTools(['search'])[0]!, ...annotations }]);
      client.callTool.mockRejectedValue(new Error('socket closed'));
      mockCreateMCPClient.mockResolvedValue(client);
      const server = makeServer();
      const { service } = makeService([server]);
      const [descriptor] = await service.listExecutableToolDescriptors(server.id);

      // Idempotence makes a retry harmless but still allows a change, so it is no read.
      expect(descriptor!.readOnlyHint).toBe(readOnlyHint);
      await expect(executeFrozenTool(service, descriptor!)).rejects.toMatchObject(expected);
    },
  );

  it('reports a call that never left the device as a plain retryable failure', async () => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service: previousLaunch } = makeService([server]);
    await previousLaunch.listExecutableToolDescriptors(server.id);

    mockCreateMCPClient.mockReset();
    mockCreateMCPClient.mockRejectedValue(new Error('network down'));
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);

    await expect(executeFrozenTool(service, descriptor!)).rejects.toMatchObject({
      code: 'mcp_tool_call_failed',
      retryable: true,
    });
  });

  it('treats an HTTP refusal as a call that did not run and reconnects for the retry', async () => {
    const expired = makeClient(makeRawTools(['search']));
    expired.callTool.mockRejectedValue(
      new SdkHttpError(SdkErrorCode.ClientHttpNotImplemented, 'Session not found', {
        status: 404,
        statusText: 'Not Found',
      }),
    );
    const fresh = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValueOnce(expired).mockResolvedValue(fresh);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);

    await expect(executeFrozenTool(service, descriptor!)).rejects.toMatchObject({
      code: 'mcp_tool_call_failed',
      retryable: true,
    });
    await expect(executeFrozenTool(service, descriptor!)).resolves.toBeDefined();
    expect(fresh.callTool).toHaveBeenCalledTimes(1);
  });

  it('shows a server question for the call in flight and withdraws it when that call ends', async () => {
    const client = makeClient(makeRawTools(['search']));
    const answer = deferred<unknown>();
    client.callTool.mockImplementation(({ options }: { options: { abortSignal: AbortSignal } }) =>
      abortable(answer.promise, options.abortSignal, 'Request was aborted'),
    );
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);
    const [tool] = service.createRuntimeTools([{ approval: 'ask', descriptor: descriptor! }]);
    const turn = new AbortController();
    const execution = tool!
      .execute({
        input: { query: 'cherry' },
        signal: turn.signal,
        toolCallId: 'call-1',
        turnId: 'turn-1',
      })
      .catch((error: unknown) => error);
    await flush();

    const question = mockElicit!(
      { message: 'Which workspace?', requestedSchema: { type: 'object', properties: {} } },
      new AbortController().signal,
    );
    await flush();
    expect(service.getElicitations()).toEqual([
      expect.objectContaining({ serverId: server.id, serverName: server.name }),
    ]);

    turn.abort();
    await expect(question).resolves.toEqual({ action: 'cancel' });
    // The call was transmitted, so cancelling locally cannot prove that it did not run.
    await expect(execution).resolves.toMatchObject({ code: 'mcp_tool_outcome_unknown' });
    expect(service.getElicitations()).toEqual([]);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
  });

  it('keeps Agent calls on the shared connection when the server refuses a resource read', async () => {
    const client = makeClient(makeRawTools(['search']));
    client.protocolInfo = { version: '2026-07-28', tools: true, resources: true, prompts: false };
    client.readResource = jest.fn(async () => {
      throw new ProtocolError(-32002, 'Resource not found');
    });
    const answer = deferred<unknown>();
    client.callTool.mockImplementation(({ options }: { options: { abortSignal: AbortSignal } }) =>
      abortable(answer.promise, options.abortSignal, 'Request was aborted'),
    );
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);
    const execution = executeFrozenTool(service, descriptor!);
    await flush();

    await expect(
      service.readResultResource({
        source: { serverId: server.id, connectionKey: await createMcpConnectionKey(server) },
        uri: 'data://missing',
      }),
    ).rejects.toBeInstanceOf(ProtocolError);
    answer.resolve({ content: [] });
    await expect(execution).resolves.toBeDefined();
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    expect(client.close).not.toHaveBeenCalled();
  });

  it('keeps a shared connection setup for an Agent call when another caller stops waiting', async () => {
    const stale = makeClient(makeRawTools(['search']));
    stale.callTool.mockRejectedValue(new Error('socket closed'));
    const fresh = makeClient(makeRawTools(['search']));
    fresh.protocolInfo = { version: '2026-07-28', tools: true, resources: true, prompts: false };
    fresh.readResource = jest.fn(async () => ({ contents: [] }));
    const connecting = deferred<FakeClient>();
    mockCreateMCPClient.mockResolvedValueOnce(stale).mockReturnValueOnce(connecting.promise);
    const server = makeServer();
    const { service } = makeService([server]);
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);
    await expect(executeFrozenTool(service, descriptor!)).rejects.toBeDefined();

    const view = new AbortController();
    const read = service.readResultResource(
      {
        source: { serverId: server.id, connectionKey: await createMcpConnectionKey(server) },
        uri: 'data://result',
      },
      view.signal,
    );
    await flush();
    const execution = executeFrozenTool(service, descriptor!);
    await flush();
    view.abort();
    await expect(read).rejects.toBeDefined();
    connecting.resolve(fresh);

    await expect(execution).resolves.toBeDefined();
    expect(fresh.callTool).toHaveBeenCalledTimes(1);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(2);
  });

  it('shares discovery timeout backoff across sends and settings summaries', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      const stalled = makeClient(makeRawTools(['search']));
      stalled.listTools.mockImplementation((args?: { options?: { signal?: AbortSignal } }) =>
        abortable(new Promise(() => undefined), args?.options?.signal, 'Request was aborted'),
      );
      mockCreateMCPClient.mockResolvedValue(stalled);
      const server = makeServer();
      const { service } = makeService([server]);
      const onUnavailable = jest.fn();

      const first = service.listExecutableToolDescriptors(server.id, onUnavailable);
      const firstAssertion = expect(first).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
      await flush();
      jest.advanceTimersByTime(15_000);
      await firstAssertion;
      expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
      expect(onUnavailable).toHaveBeenCalledTimes(1);

      await expect(
        service.listExecutableToolDescriptors(server.id, onUnavailable),
      ).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
      expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
      expect(onUnavailable).toHaveBeenCalledTimes(2);

      const timedOutSummary = {
        [server.id]: { state: 'error', lastError: 'MCP request timed out.' },
      };
      await expect(service.getRuntimeSummaries([server])).resolves.toMatchObject(timedOutSummary);
      expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);

      mockCreateMCPClient.mockImplementationOnce(() => new Promise<FakeClient>(() => undefined));
      const forced = service.getRuntimeSummaries([server], { force: true });
      await flush();
      expect(mockCreateMCPClient).toHaveBeenCalledTimes(2);
      jest.advanceTimersByTime(15_000);
      await expect(forced).resolves.toMatchObject(timedOutSummary);

      jest.advanceTimersByTime(59_999);
      await expect(service.getRuntimeSummaries([server])).resolves.toMatchObject(timedOutSummary);
      expect(mockCreateMCPClient).toHaveBeenCalledTimes(2);
      jest.advanceTimersByTime(1);
      const third = service.listExecutableToolDescriptors(server.id, onUnavailable);
      await flush();
      expect(mockCreateMCPClient).toHaveBeenCalledTimes(3);
      jest.advanceTimersByTime(15_000);
      await expect(third).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  it('cancels a live discovery with the turn signal without recording a failure', async () => {
    const client = makeClient(makeRawTools(['search']));
    client.listTools.mockImplementationOnce((args?: { options?: { signal?: AbortSignal } }) =>
      abortable(new Promise(() => undefined), args?.options?.signal, 'Request was aborted'),
    );
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    const turn = new AbortController();

    const cancelled = service.listExecutableToolDescriptors(server.id, undefined, turn.signal);
    const assertion = expect(cancelled).rejects.toMatchObject({ code: 'mcp_tool_cancelled' });
    await flush();
    turn.abort();
    await assertion;

    // The pooled client survives the cancelled request and the next turn lists at once.
    await expect(service.listExecutableToolDescriptors(server.id)).resolves.toHaveLength(1);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    expect(client.listTools).toHaveBeenCalledTimes(2);
  });

  it('forgets the stored catalog on invalidation but keeps it for a disabled server', async () => {
    const client = makeClient(makeRawTools(['search']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server = makeServer();
    const { service } = makeService([server]);
    await service.listExecutableToolDescriptors(server.id);
    expect(storedFiles.has(catalogPath(server.id))).toBe(true);

    service.invalidateServer(server.id, { preserveSnapshot: true });
    expect(storedFiles.has(catalogPath(server.id))).toBe(true);

    service.invalidateServer(server.id);
    expect(storedFiles.has(catalogPath(server.id))).toBe(false);
  });

  it('serves a validated partial catalog while repeated discovery failures back off, then stores recovery', async () => {
    let now = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const warning = 'Feishu document tools could not be loaded (network).';
    const partial = {
      ...makeClient(makeRawTools(['calendar_get_primary'])),
      discoveryWarnings: [warning],
    };
    mockCreateMCPClient.mockResolvedValue(partial);
    const server: McpServer = {
      ...makeServer(),
      origin: 'builtin',
      endpointUrl: null,
      headers: undefined,
      builtinId: 'feishu',
      authorizationId: 'grant-1',
    };
    const { service } = makeService([server]);
    const onUnavailable = jest.fn();

    await service.cachePluginToolCatalog(server.id, {
      tools: makeRawTools(['calendar_get_primary']),
      discoveryWarnings: [warning],
      serverInfo: partial.serverInfo,
    });
    await expect(
      service.listExecutableToolDescriptors(server.id, onUnavailable),
    ).resolves.toHaveLength(1);
    expect(storedFiles.has(catalogPath(server.id))).toBe(false);
    expect(mockCreateMCPClient).not.toHaveBeenCalled();
    expect(onUnavailable).toHaveBeenCalledWith(warning);

    let listings = 0;
    for (const delay of [30_000, 60_000, 120_000, 240_000, 300_000, 300_000]) {
      now += delay - 1;
      await expect(service.listExecutableToolDescriptors(server.id)).resolves.toHaveLength(1);
      await flush();
      expect(partial.listTools).toHaveBeenCalledTimes(listings);

      now += 1;
      const refresh = deferred<ListToolsResult>();
      partial.listTools.mockReturnValueOnce(refresh.promise);
      // A send returns the partial catalog even while the retry is still pending.
      await expect(service.listExecutableToolDescriptors(server.id)).resolves.toHaveLength(1);
      await flush();
      listings += 1;
      expect(partial.listTools).toHaveBeenCalledTimes(listings);
      await service.listExecutableToolDescriptors(server.id);
      expect(partial.listTools).toHaveBeenCalledTimes(listings);
      refresh.resolve({ tools: makeRawTools(['calendar_get_primary']) });
      await flush();
      expect(storedFiles.has(catalogPath(server.id))).toBe(false);
    }

    now += 300_000;
    partial.discoveryWarnings = [];
    await service.listExecutableToolDescriptors(server.id, onUnavailable);
    expect(onUnavailable).toHaveBeenCalledTimes(2);
    await flush();
    listings += 1;
    expect(partial.listTools).toHaveBeenCalledTimes(listings);
    expect(storedFiles.has(catalogPath(server.id))).toBe(true);
    await service.listExecutableToolDescriptors(server.id);
    expect(partial.listTools).toHaveBeenCalledTimes(listings);

    // A new partial failure after complete recovery starts at the first delay again.
    partial.discoveryWarnings = [warning];
    await service.listTools(server.id);
    listings += 1;
    now += 29_999;
    await service.listExecutableToolDescriptors(server.id);
    expect(partial.listTools).toHaveBeenCalledTimes(listings);
    now += 1;
    await service.listExecutableToolDescriptors(server.id);
    await flush();
    expect(partial.listTools).toHaveBeenCalledTimes(listings + 1);
  });

  it('reuses validated plugin tools across sends and restarts without connecting until invocation', async () => {
    const client = makeClient(makeRawTools(['get_me']));
    mockCreateMCPClient.mockResolvedValue(client);
    const server: McpServer = {
      ...makeServer(),
      origin: 'builtin',
      builtinId: 'github',
      endpointUrl: null,
      headers: undefined,
      authorizationId: 'grant-1',
    };
    const { service } = makeService([server]);
    await service.cachePluginToolCatalog(server.id, {
      tools: makeRawTools(['get_me', 'unreviewed_upstream_tool']),
      discoveryWarnings: [],
      serverInfo: client.serverInfo,
    });
    const [descriptor] = await service.listExecutableToolDescriptors(server.id);
    await service.listExecutableToolDescriptors(server.id);
    const { service: restarted } = makeService([server]);
    await expect(restarted.listExecutableToolDescriptors(server.id)).resolves.toEqual([
      expect.objectContaining({ rawToolName: 'get_me' }),
    ]);
    expect(mockCreateMCPClient).not.toHaveBeenCalled();
    expect(JSON.parse(storedFiles.get(catalogPath(server.id))!).connectionKey).toBe(
      'builtin:github:grant-1',
    );

    await executeFrozenTool(service, descriptor!);
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    expect(client.listTools).toHaveBeenCalledTimes(1);
    expect(client.callTool).toHaveBeenCalledTimes(1);
  });

  it('waits for the validated catalog handoff when a send arrives before the server read finishes', async () => {
    const server: McpServer = {
      ...makeServer(),
      origin: 'builtin',
      builtinId: 'github',
      endpointUrl: null,
      headers: undefined,
      authorizationId: 'grant-1',
    };
    const { service, getById } = makeService([server]);
    const saved = deferred<McpServer>();
    getById.mockImplementationOnce(() => saved.promise);
    const preparation = service.cachePluginToolCatalog(server.id, {
      tools: makeRawTools(['get_me']),
      discoveryWarnings: [],
      serverInfo: { name: 'GitHub', version: '1' },
    });
    let prepared = false;
    const send = service.listExecutableToolDescriptors(server.id).then((tools) => {
      prepared = true;
      return tools;
    });
    await flush();
    expect(prepared).toBe(false);
    expect(mockCreateMCPClient).not.toHaveBeenCalled();
    saved.resolve(server);
    await preparation;
    await expect(send).resolves.toHaveLength(1);
    expect(mockCreateMCPClient).not.toHaveBeenCalled();
  });

  it('does not let an invalidated cache handoff overwrite a replacement grant catalog', async () => {
    const server: McpServer = {
      ...makeServer(),
      origin: 'builtin',
      builtinId: 'github',
      endpointUrl: null,
      headers: undefined,
      authorizationId: 'grant-1',
    };
    const replacement = { ...server, authorizationId: 'grant-2' };
    const { service, getById } = makeService([replacement]);
    const previous = deferred<McpServer>();
    getById.mockImplementationOnce(() => previous.promise);
    const metadata = { discoveryWarnings: [], serverInfo: { name: 'GitHub', version: '1' } };
    const oldPreparation = service.cachePluginToolCatalog(server.id, {
      ...metadata,
      tools: makeRawTools(['get_me']),
    });
    service.invalidateServer(server.id);
    await service.cachePluginToolCatalog(server.id, {
      ...metadata,
      tools: makeRawTools(['issue_write']),
    });
    previous.resolve(server);
    await oldPreparation;
    await expect(service.listExecutableToolDescriptors(server.id)).resolves.toEqual([
      expect.objectContaining({ rawToolName: 'issue_write' }),
    ]);
    expect(JSON.parse(storedFiles.get(catalogPath(server.id))!).connectionKey).toBe(
      'builtin:github:grant-2',
    );
    expect(mockCreateMCPClient).not.toHaveBeenCalled();
  });
});

describe('cached MCP prompts', () => {
  const prompt: McpPromptEntry = {
    kind: 'prompt',
    key: 'review',
    title: 'Review changes',
    arguments: [{ name: 'topic', required: true }],
  };

  function promptClient() {
    const client = makeClient(makeRawTools(['search']));
    client.protocolInfo = { version: '2026-07-28', tools: true, resources: false, prompts: true };
    client.listPrompts = jest.fn(async () => ({
      prompts: [{ name: prompt.key, title: prompt.title, arguments: prompt.arguments }],
    }));
    client.getPrompt = jest.fn(async () => ({
      messages: [{ role: 'user', content: { type: 'text', text: 'Review this topic.' } }],
    }));
    return client;
  }

  it('discovers on connection and restores prompt menus from disk without a connection', async () => {
    const server = makeServer();
    const client = promptClient();
    mockCreateMCPClient.mockResolvedValue(client);
    const { service } = makeService([server]);
    const changed = jest.fn();
    const unsubscribe = service.subscribePromptCatalogs(changed);

    await service.getRuntimeSummaries([server]);
    await flush();
    expect(changed).toHaveBeenCalled();
    expect(JSON.parse(storedFiles.get(catalogPath(server.id))!).prompts).toEqual([prompt]);
    mockCreateMCPClient.mockClear();
    client.listPrompts!.mockClear();

    const restarted = new McpRuntimeService();
    await expect(restarted.getCachedPrompts()).resolves.toEqual({ [server.id]: [prompt] });
    await expect(restarted.getCachedPrompts()).resolves.toEqual({ [server.id]: [prompt] });
    expect(mockCreateMCPClient).not.toHaveBeenCalled();
    expect(client.listPrompts).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('never discovers a missing catalog from a menu read', async () => {
    const server = makeServer();
    const { service } = makeService([server]);
    await expect(service.getCachedPrompts()).resolves.toEqual({ [server.id]: [] });
    expect(mockCreateMCPClient).not.toHaveBeenCalled();
  });

  it('does not reuse a prompt catalog after credentials change, disable, or invalidation', async () => {
    const server = makeServer({ headers: { Authorization: 'Bearer old' } });
    mockCreateMCPClient.mockResolvedValue(promptClient());
    const { service } = makeService([server]);
    await service.getRuntimeSummaries([server]);
    await flush();
    server.isEnabled = false;
    await expect(service.getCachedPrompts()).resolves.toEqual({});
    server.isEnabled = true;
    server.headers = { Authorization: 'Bearer changed' };
    await expect(new McpRuntimeService().getCachedPrompts()).resolves.toEqual({ [server.id]: [] });
    const changed = jest.fn();
    service.subscribePromptCatalogs(changed);
    service.invalidateServer(server.id);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(storedFiles.has(catalogPath(server.id))).toBe(false);
  });

  it('keeps tools and the stored prompt menu when optional prompt discovery fails', async () => {
    const server = makeServer();
    mockCreateMCPClient.mockResolvedValue(promptClient());
    await makeService([server]).service.getRuntimeSummaries([server]);
    await flush();
    const failing = promptClient();
    failing.listPrompts!.mockRejectedValue(new Error('Prompt catalog offline'));
    mockCreateMCPClient.mockResolvedValue(failing);
    const { service } = makeService([server]);
    // A settings read discovers live before anything restores the stored file.
    await service.getRuntimeSummaries([server]);
    await flush();
    await expect(service.listExecutableToolDescriptors(server.id)).resolves.toHaveLength(1);
    await expect(service.getCachedPrompts()).resolves.toEqual({ [server.id]: [prompt] });
    expect(JSON.parse(storedFiles.get(catalogPath(server.id))!).prompts).toEqual([prompt]);
  });

  it('refreshes a stored catalog written before prompt discovery on the next turn', async () => {
    const server = makeServer();
    const client = promptClient();
    mockCreateMCPClient.mockResolvedValue(client);
    await makeService([server]).service.getRuntimeSummaries([server]);
    await flush();
    const stored = JSON.parse(storedFiles.get(catalogPath(server.id))!);
    delete stored.prompts;
    storedFiles.set(catalogPath(server.id), JSON.stringify(stored));
    client.listPrompts!.mockClear();

    const { service } = makeService([server]);
    await expect(service.getCachedPrompts()).resolves.toEqual({ [server.id]: [] });
    await service.listExecutableToolDescriptors(server.id);
    await flush();
    expect(client.listPrompts).toHaveBeenCalledTimes(1);
    await expect(service.getCachedPrompts()).resolves.toEqual({ [server.id]: [prompt] });
  });

  it('resolves a prompt on the shared connection and rejects an inactive Agent binding', async () => {
    const server = makeServer();
    const client = promptClient();
    mockCreateMCPClient.mockResolvedValue(client);
    const { service } = makeService([server]);
    await service.getRuntimeSummaries([server]);
    await flush();
    const binding: AgentToolBinding = {
      id: 'binding-1',
      agentId: 'agent-1',
      serverId: server.id,
      source: 'mcp',
      enabled: true,
      approval: 'ask',
      displayNameSnapshot: server.name,
      createdAt: server.createdAt,
      updatedAt: server.updatedAt,
    };
    jest.spyOn(agentToolBindingService, 'list').mockResolvedValue({ items: [binding] });
    await expect(
      service.readPrompt(binding.agentId, server.id, prompt.key, { topic: 'Changes' }),
    ).resolves.toMatchObject({
      title: prompt.title,
      text: expect.stringContaining('Review this topic.'),
    });
    expect(mockCreateMCPClient).toHaveBeenCalledTimes(1);
    expect(client.getPrompt).toHaveBeenCalledWith(
      { name: prompt.key, arguments: { topic: 'Changes' } },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    // A server that no longer knows the prompt refreshes the catalog on its connection.
    client.getPrompt!.mockRejectedValueOnce(new ProtocolError(-32602, 'Unknown prompt: review'));
    client.listPrompts!.mockClear();
    await expect(
      service.readPrompt(binding.agentId, server.id, prompt.key, { topic: 'Changes' }),
    ).rejects.toMatchObject({ code: 'mcp_tool_call_failed' });
    await flush();
    expect(client.listPrompts).toHaveBeenCalledTimes(1);
    expect(client.close).not.toHaveBeenCalled();

    binding.enabled = false;
    await expect(
      service.readPrompt(binding.agentId, server.id, prompt.key, { topic: 'Changes' }),
    ).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
    expect(client.getPrompt).toHaveBeenCalledTimes(2);
  });
});
