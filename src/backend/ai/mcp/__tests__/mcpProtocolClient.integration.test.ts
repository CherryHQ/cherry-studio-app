import { createHash as mockCreateHash } from 'node:crypto';
import { TransformStream as NodeTransformStream } from 'node:stream/web';

import {
  Client,
  InsufficientScopeError,
  SdkErrorCode,
  SdkHttpError,
} from '@modelcontextprotocol/client';
import { DefaultJsonSchemaValidator } from '@modelcontextprotocol/client/_shims';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/client/validators/cf-worker';

import { mcpServerService } from '@/backend/data/services/McpServerService';
import { McpLegacyFallbackError } from '@/shared/contracts/mcp';
import type { RemoteMcpServer } from '@/shared/data/types/mcpServer';

import { classifyMcpCallRejection, createRemoteMcpClient } from '../mcpProtocolClient';
import { McpRuntimeService } from '../McpRuntimeService';

const mockFetch = jest.fn();
jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockFetch(...args) }));

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_algorithm: string, value: string) =>
    mockCreateHash('sha256').update(value).digest('hex'),
}));
jest.mock('../mcpToolCatalogStore', () => ({
  ...jest.requireActual('../mcpToolCatalogStore'),
  readMcpToolCatalog: jest.fn(),
  writeMcpToolCatalog: jest.fn(),
}));

globalThis.TransformStream = NodeTransformStream as typeof TransformStream;

function fixture(
  probe: '500' | 'network' | 'html' | 'unrecognized' | 'modern' | 'silent',
  legacyFails: boolean | 'unsupported' | 401 | 403 | 'insufficient_scope' = false,
  report?: { outputSchema: object; response: object },
) {
  const methods: string[] = [];
  mockFetch.mockImplementation(async (_url: string, init: RequestInit) => {
    if (init.method === 'DELETE') return new Response(null, { status: 200 });
    const request = JSON.parse(String(init.body));
    methods.push(request.method);
    if (request.method === 'server/discover') {
      if (probe === 'silent') return new Promise<Response>(() => {});
      if (probe === 'modern')
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: request.id,
            result: {
              supportedVersions: ['2026-07-28'],
              capabilities: { tools: {} },
              _meta: {
                'io.modelcontextprotocol/serverInfo': { name: 'fixture', version: '1' },
              },
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      if (probe === 'network') throw new TypeError('socket closed');
      if (probe === '500') return new Response('error', { status: 500 });
      if (probe === 'html')
        return new Response('<html>error</html>', { headers: { 'content-type': 'text/html' } });
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: request.id,
          error: { code: -32601, message: 'unknown' },
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    }
    if (request.method === 'initialize' && legacyFails === 'unsupported')
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: request.id,
          error: {
            code: -32022,
            message: 'Unsupported protocol version',
            data: { supported: ['2026-07-28'] },
          },
        }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      );
    if (request.method === 'initialize' && legacyFails === 'insufficient_scope')
      return new Response('error', {
        status: 403,
        headers: { 'www-authenticate': 'Bearer error="insufficient_scope", scope="tools:read"' },
      });
    if (request.method === 'initialize' && legacyFails)
      return new Response('error', {
        status: typeof legacyFails === 'number' ? legacyFails : 500,
      });
    if (report && request.method === 'tools/call') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...report.response }), {
        headers: { 'content-type': 'application/json' },
      });
    }
    const result =
      request.method === 'initialize'
        ? {
            protocolVersion: '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'fixture', version: '1' },
          }
        : {
            ...(probe === 'modern'
              ? { resultType: 'complete', ttlMs: 60_000, cacheScope: 'private' }
              : {}),
            tools: report
              ? [
                  {
                    name: 'get_weekly_report',
                    inputSchema: {
                      type: 'object',
                      properties: { week: { type: 'string', nullable: true } },
                      unevaluatedProperties: false,
                    },
                    outputSchema: report.outputSchema,
                  },
                ]
              : Array.from({ length: 67 }, (_, i) => ({
                  name: `tool_${i}`,
                  inputSchema: { type: 'object' },
                })),
          };
    if (request.id === undefined) return new Response(null, { status: 202 });
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }), {
      headers: { 'content-type': 'application/json' },
    });
  });
  return methods;
}

function open(onLegacyPreferenceChanged = jest.fn(), shouldUseLegacyProtocol = false) {
  return createRemoteMcpClient({
    config: { endpointUrl: 'https://example.com/mcp' },
    signal: new AbortController().signal,
    foreground: false,
    authorization: { token: jest.fn(), rejected: jest.fn() },
    onLegacyPreferenceChanged,
    shouldUseLegacyProtocol,
  });
}

describe.each(['default', 'mobile'])('tool output with the %s validator', (platform) => {
  const content = [{ type: 'text', text: 'weekly report' }];
  const outputSchema = {
    type: 'object',
    properties: { report: { anyOf: [{ type: 'string' }, { type: 'number' }] } },
  };
  const call = {
    name: 'get_weekly_report',
    args: {},
    options: { abortSignal: new AbortController().signal },
  };

  beforeEach(() => {
    if (platform === 'mobile') {
      const mobile = new CfWorkerJsonSchemaValidator();
      jest
        .spyOn(DefaultJsonSchemaValidator.prototype, 'getValidator')
        .mockImplementation(mobile.getValidator.bind(mobile));
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    { outputSchema, result: { content, structuredContent: { report: null } } },
    { outputSchema, result: { content } },
    {
      outputSchema: { type: 'object', $schema: 'https://example.com/unknown' },
      result: { content, structuredContent: {} },
    },
  ])(
    'returns the complete result without refreshing or replaying %j',
    async ({ outputSchema, result }) => {
      const methods = fixture('modern', false, {
        outputSchema,
        response: { result: { resultType: 'complete', ...result } },
      });
      const client = await open();
      try {
        await client.listTools();
        await expect(client.callTool(call)).resolves.toMatchObject(result);
        expect(methods).toEqual(['server/discover', 'tools/list', 'tools/call']);
      } finally {
        await client.close();
      }
    },
  );

  it('delivers the report to the Agent after discovery without resetting the connection', async () => {
    // Node's Response.json creates nested objects outside Jest's realm. Parse in the app realm.
    jest.spyOn(Response.prototype, 'json').mockImplementation(async function (this: Response) {
      return JSON.parse(await this.text());
    });
    const structuredContent = { report: null };
    const methods = fixture('modern', false, {
      outputSchema,
      response: { result: { resultType: 'complete', content, structuredContent } },
    });
    const service = new McpRuntimeService();
    const close = jest.spyOn(Client.prototype, 'close');
    jest.spyOn(mcpServerService, 'getById').mockResolvedValue({
      id: 'reports',
      name: 'Reports',
      endpointUrl: 'https://example.com/mcp',
      isEnabled: true,
      disabledTools: [],
      createdAt: '',
      updatedAt: '',
    });
    try {
      const onUnavailable = jest.fn();
      const descriptors = await service.listExecutableToolDescriptors('reports', onUnavailable);
      expect(onUnavailable).not.toHaveBeenCalled();
      expect(descriptors).toMatchObject([{ rawToolName: call.name }]);
      const [tool] = service.createRuntimeTools([{ approval: 'ask', descriptor: descriptors[0]! }]);
      await expect(
        tool!.execute({
          input: { week: null },
          signal: new AbortController().signal,
          toolCallId: 'call',
          turnId: 'turn',
        }),
      ).resolves.toMatchObject({
        value: { content, structuredContent },
        modelContent: [...content, { type: 'text', text: JSON.stringify(structuredContent) }],
      });
      expect(methods).toEqual(['server/discover', 'tools/list', 'tools/call']);
      expect(close).not.toHaveBeenCalled();
    } finally {
      await service._doStop();
    }
  });

  it('preserves a real InvalidParams rejection', async () => {
    fixture('modern', false, {
      outputSchema,
      response: { error: { code: -32602, message: 'bad range' } },
    });
    const client = await open();
    try {
      await client.listTools();
      const error = await client.callTool(call).catch((error: unknown) => error);
      expect(classifyMcpCallRejection(error)).toMatchObject({
        failure: { message: 'The MCP server rejected the call: bad range' },
        staleCatalog: true,
      });
    } finally {
      await client.close();
    }
  });
});

it.each(['500', 'network', 'html'] as const)(
  'recovers from a %s probe with a usable legacy client',
  async (probe) => {
    const methods = fixture(probe);
    const callback = jest.fn();
    const client = await open(callback);
    expect((await client.listTools()).tools).toHaveLength(67);
    expect(
      methods.filter((method) => method === 'server/discover' || method === 'initialize'),
    ).toEqual(['server/discover', 'initialize']);
    expect(callback).toHaveBeenCalledTimes(1);
    await client.close();
  },
);

it('leaves SDK internal legacy negotiation alone', async () => {
  const methods = fixture('unrecognized');
  const callback = jest.fn();
  const client = await open(callback);
  expect((await client.listTools()).tools).toHaveLength(67);
  expect(
    methods.filter((method) => method === 'server/discover' || method === 'initialize'),
  ).toEqual(['server/discover', 'initialize']);
  expect(callback).not.toHaveBeenCalled();
  await client.close();
});

it.each([
  [401, false],
  [403, false],
  ['insufficient_scope', false],
  [401, true],
  [403, true],
  ['insufficient_scope', true],
] as const)(
  'preserves a legacy %s rejection with cached preference %s',
  async (legacyFailure, shouldUseLegacyProtocol) => {
    const methods = fixture('500', legacyFailure);
    const callback = jest.fn();
    const error = await createRemoteMcpClient({
      config: {
        endpointUrl: 'https://example.com/mcp',
        headers: { Authorization: 'Bearer expired-static-token' },
      },
      signal: new AbortController().signal,
      foreground: false,
      authorization: { token: jest.fn(), rejected: jest.fn() },
      onLegacyPreferenceChanged: callback,
      shouldUseLegacyProtocol,
    }).catch((value: unknown) => value);
    if (legacyFailure === 'insufficient_scope') {
      expect(error).toBeInstanceOf(InsufficientScopeError);
      expect(error).toMatchObject({ requiredScope: 'tools:read' });
    } else {
      expect(error).toBeInstanceOf(SdkHttpError);
      expect(error).toMatchObject({
        code: SdkErrorCode.ClientHttpNotImplemented,
        status: legacyFailure,
      });
    }
    expect(
      methods.filter((method) => method === 'server/discover' || method === 'initialize'),
    ).toEqual(shouldUseLegacyProtocol ? ['initialize'] : ['server/discover', 'initialize']);
    expect(callback).not.toHaveBeenCalled();
  },
);

it('retains both failures without exposing upstream messages', async () => {
  fixture('500', true);
  const callback = jest.fn();
  const error = await open(callback).catch((value: unknown) => value);
  expect(error).toBeInstanceOf(McpLegacyFallbackError);
  expect(error).toMatchObject({
    message: 'MCP protocol negotiation and the legacy connection attempt both failed.',
    negotiationError: expect.any(Error),
    cause: expect.any(Error),
  });
  expect(callback).not.toHaveBeenCalled();
});

it('connects through modern discovery without an explicit legacy fallback', async () => {
  const methods = fixture('modern');
  const callback = jest.fn();
  const serverVersion = jest.spyOn(Client.prototype, 'getServerVersion');
  try {
    const client = await open(callback);
    try {
      expect(serverVersion).toHaveLastReturnedWith({ name: 'fixture', version: '1' });
      expect(client.serverInfo).toEqual({ name: 'fixture', version: '1' });
      expect(client.protocolInfo?.version).toBe('2026-07-28');
      expect((await client.listTools()).tools).toHaveLength(67);
      expect(methods.filter((method) => method === 'server/discover')).toHaveLength(1);
      expect(methods.filter((method) => method === 'tools/list')).toHaveLength(1);
      expect(methods).not.toContain('initialize');
      expect(callback).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  } finally {
    serverVersion.mockRestore();
  }
});

it('recovers a cached legacy connection after the server switches to modern only', async () => {
  const methods = fixture('modern', 'unsupported');
  const callback = jest.fn();
  const client = await open(callback, true);
  try {
    expect(client.protocolInfo?.version).toBe('2026-07-28');
    expect((await client.listTools()).tools).toHaveLength(67);
    expect(
      methods.filter((method) => method === 'initialize' || method === 'server/discover'),
    ).toEqual(['initialize', 'server/discover']);
    expect(callback.mock.calls).toEqual([[false]]);
  } finally {
    await client.close();
  }
});

it('preserves REQUEST_TIMEOUT for a silent probe without an explicit legacy fallback', async () => {
  jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  try {
    const methods = fixture('silent');
    const callback = jest.fn();
    const connection = open(callback);
    const assertion = expect(connection).rejects.toMatchObject({
      code: SdkErrorCode.RequestTimeout,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(methods).toEqual(['server/discover']);
    await jest.advanceTimersByTimeAsync(15_000);
    await assertion;
    expect(methods.filter((method) => method === 'server/discover')).toHaveLength(1);
    expect(methods).not.toContain('initialize');
    expect(callback).not.toHaveBeenCalled();
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});

it('closes the connected legacy client when fallback publication throws', async () => {
  const methods = fixture('500');
  const publicationError = new Error('publication failed');
  const callback = jest.fn(() => {
    throw publicationError;
  });
  const originalClose = Client.prototype.close;
  const closedIdentities: ReturnType<Client['getServerVersion']>[] = [];
  const close = jest.spyOn(Client.prototype, 'close').mockImplementation(function (this: Client) {
    closedIdentities.push(this.getServerVersion());
    return originalClose.call(this);
  });
  try {
    await expect(open(callback)).rejects.toBe(publicationError);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(methods.filter((method) => method === 'initialize')).toHaveLength(1);
    expect(close).toHaveBeenCalledTimes(2);
    expect(closedIdentities[1]).toEqual({ name: 'fixture', version: '1' });
  } finally {
    close.mockRestore();
  }
});

it('loads all 300 tools through the runtime and calls tools from different pages on later turns', async () => {
  const calls: string[] = [];
  const cursorsSeen: (string | undefined)[] = [];
  mockFetch.mockImplementation(async (_url: string, init: RequestInit) => {
    if (init.method === 'GET') return new Response(null, { status: 405 });
    if (init.method === 'DELETE') return new Response(null, { status: 200 });
    const request = JSON.parse(String(init.body));
    if (request.method === 'server/discover') {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: request.id,
          result: {
            supportedVersions: ['2026-07-28'],
            capabilities: { tools: {} },
            _meta: {
              'io.modelcontextprotocol/serverInfo': { name: 'paginated-fixture', version: '1' },
            },
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    }
    if (request.method === 'tools/list') {
      const cursor = request.params?.cursor as string | undefined;
      cursorsSeen.push(cursor);
      const pageIndex = cursor === undefined ? 0 : Number(cursor);
      const start = pageIndex * 100;
      const tools = Array.from({ length: 100 }, (_, i) => ({
        name: `tool_${start + i}`,
        inputSchema: { type: 'object' },
      }));
      const nextCursor = pageIndex < 2 ? String(pageIndex + 1) : undefined;
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: request.id,
          result: {
            resultType: 'complete',
            ttlMs: 60_000,
            cacheScope: 'private',
            tools,
            ...(nextCursor ? { nextCursor } : {}),
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    }
    if (request.method === 'tools/call') {
      calls.push(request.params.name);
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: request.id,
          result: {
            resultType: 'complete',
            content: [{ type: 'text', text: request.params.name }],
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    }
    if (request.id === undefined) return new Response(null, { status: 202 });
    throw new Error(`Unexpected method ${request.method}`);
  });

  const service = new McpRuntimeService();
  const config = { endpointUrl: 'https://example.com/mcp' };
  try {
    const info = await service.getServerInfo(config);
    expect(info.name).toBe('paginated-fixture');
    expect(cursorsSeen).toEqual([]);

    const server: RemoteMcpServer = {
      ...config,
      id: 'saved-paginated-server',
      name: info.name,
      isEnabled: true,
      disabledTools: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    jest.spyOn(mcpServerService, 'getById').mockResolvedValue(server);
    await expect(service.listTools(server.id)).resolves.toHaveLength(300);
    expect(cursorsSeen).toEqual([undefined, '1', '2']);

    for (const [turn, toolIndex] of [0, 299].entries()) {
      const descriptors = await service.listExecutableToolDescriptors(server.id);
      expect(descriptors).toHaveLength(300);
      const descriptor = descriptors[toolIndex]!;
      const [tool] = service.createRuntimeTools([{ approval: 'ask', descriptor }]);
      await expect(
        tool!.execute({
          input: {},
          signal: new AbortController().signal,
          toolCallId: `call-${turn}`,
          turnId: `turn-${turn}`,
        }),
      ).resolves.toMatchObject({ modelContent: [{ type: 'text', text: `tool_${toolIndex}` }] });
    }
    expect(calls).toEqual(['tool_0', 'tool_299']);
    expect(cursorsSeen).toEqual([undefined, '1', '2']);
  } finally {
    await service._doStop();
    jest.restoreAllMocks();
  }
});
