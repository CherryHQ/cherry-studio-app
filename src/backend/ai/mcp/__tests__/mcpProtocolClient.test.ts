import { ProtocolError, SdkError, SdkErrorCode, SdkHttpError } from '@modelcontextprotocol/client';

import {
  McpAuthorizationError,
  McpLegacyFallbackError,
  McpRedirectError,
} from '@/shared/contracts/mcp';

import { classifyMcpCallRejection, createRemoteMcpClient } from '../mcpProtocolClient';

const mockTool = { name: 'write', inputSchema: { type: 'object' } };
const mockCall = jest.fn();
const mockListTools = jest.fn();
const mockClose = jest.fn(async () => {});
const mockConnect = jest.fn(async () => {});
const mockExpoFetch = jest.fn();
let mockOptions: Record<string, unknown>;
const mockAttempts: { options: Record<string, unknown>; close: jest.Mock }[] = [];
let mockTransport: {
  fetch: typeof fetch;
  authProvider?: unknown;
  onInsufficientScope?: unknown;
  requestInit?: RequestInit;
};
let mockHandler: (
  request: { params: unknown },
  context: { mcpReq: { signal: AbortSignal } },
) => Promise<unknown>;
let mockListResult: object;

jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockExpoFetch(...args) }));
jest.mock('@modelcontextprotocol/client', () => ({
  ...jest.requireActual('@modelcontextprotocol/client'),
  Client: class {
    constructor(_info: unknown, options: Record<string, unknown>) {
      mockOptions = options;
      mockAttempts.push({ options, close: this.close });
    }
    connect = mockConnect;
    close = jest.fn(async () => mockClose());
    getServerVersion = () => ({ name: 'Server', version: '1' });
    getServerCapabilities = () => ({ tools: {}, resources: {}, prompts: {} });
    getProtocolEra = () => 'modern';
    setRequestHandler = (_method: string, handler: typeof mockHandler) => {
      mockHandler = handler;
    };
    listTools = mockListTools;
    callTool = mockCall;
    listResources = async () => ({ resources: [] });
    listResourceTemplates = async () => ({ resourceTemplates: [] });
    readResource = async () => ({ contents: [] });
    listPrompts = async () => ({ prompts: [] });
    getPrompt = async () => ({ messages: [] });
  },
  StreamableHTTPClientTransport: class {
    protocolVersion = '2026-07-28';
    constructor(_url: URL, options: typeof mockTransport) {
      mockTransport = options;
    }
  },
}));

const endpointUrl = 'https://mcp.example/mcp';
const authorization = { token: jest.fn(), rejected: jest.fn() };
function open(elicit?: Parameters<typeof createRemoteMcpClient>[0]['elicit']) {
  return createRemoteMcpClient({
    config: { endpointUrl },
    signal: new AbortController().signal,
    foreground: true,
    authorization,
    elicit,
  });
}

function streamingResponse(body: ReadableStream<Uint8Array>, contentType: string) {
  const response = new Response(null, { headers: { 'content-type': contentType } });
  // Expo's response creates its body with the runtime's stream implementation.
  Object.defineProperty(response, 'body', { value: body, configurable: true });
  return response;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAttempts.length = 0;
  mockListResult = { tools: [mockTool], ttlMs: 1000 };
  mockListTools.mockImplementation(async () => mockListResult);
  mockCall.mockResolvedValue({ content: [{ type: 'text', text: 'done' }] });
  authorization.token.mockResolvedValue(undefined);
});

describe('native MCP protocol boundary', () => {
  it('closes the failed attempt before opening a fresh legacy client', async () => {
    const callback = jest.fn();
    mockConnect.mockImplementationOnce(async () => {
      throw new SdkError(SdkErrorCode.EraNegotiationFailed, 'failed');
    });
    mockConnect.mockImplementationOnce(async () => {
      expect(mockAttempts[0]!.close).toHaveBeenCalledTimes(1);
    });
    const client = await createRemoteMcpClient({
      config: { endpointUrl },
      signal: new AbortController().signal,
      foreground: false,
      authorization,
      onLegacyPreferenceChanged: callback,
    });
    expect(mockAttempts.map(({ options }) => options.versionNegotiation)).toEqual([
      { mode: 'auto', probe: { maxRetries: 0, timeoutMs: 15_000 } },
      { mode: 'legacy' },
    ]);
    expect(mockAttempts[1]!.close).not.toHaveBeenCalled();
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(true);
    await client.close();
    expect(mockAttempts[0]!.close).toHaveBeenCalledTimes(1);
    expect(mockAttempts[1]!.close).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'does not retry an aborted negotiation with legacy preference %s',
    async (shouldUseLegacyProtocol) => {
      const controller = new AbortController();
      const callback = jest.fn();
      mockConnect.mockImplementationOnce(async () => {
        controller.abort();
        throw new SdkError(SdkErrorCode.EraNegotiationFailed, 'failed');
      });
      await expect(
        createRemoteMcpClient({
          config: { endpointUrl },
          signal: controller.signal,
          foreground: false,
          authorization,
          shouldUseLegacyProtocol,
          onLegacyPreferenceChanged: callback,
        }),
      ).rejects.toBeDefined();
      expect(mockAttempts).toHaveLength(1);
      expect(callback).not.toHaveBeenCalled();
    },
  );

  it('keeps a working legacy preference without probing', async () => {
    const callback = jest.fn();
    const client = await createRemoteMcpClient({
      config: { endpointUrl },
      signal: new AbortController().signal,
      foreground: false,
      authorization,
      shouldUseLegacyProtocol: true,
      onLegacyPreferenceChanged: callback,
    });
    expect(mockAttempts).toHaveLength(1);
    expect(mockAttempts[0]!.options.versionNegotiation).toEqual({ mode: 'legacy' });
    expect(callback).not.toHaveBeenCalled();
    await client.close();
  });

  it('forgets a failed legacy preference before a fresh automatic negotiation', async () => {
    mockConnect.mockRejectedValueOnce(new Error('legacy is no longer supported'));
    const callback = jest.fn();
    mockConnect.mockImplementationOnce(async () => {
      expect(mockAttempts[0]!.close).toHaveBeenCalledTimes(1);
      expect(callback).toHaveBeenCalledWith(false);
    });
    const client = await createRemoteMcpClient({
      config: { endpointUrl },
      signal: new AbortController().signal,
      foreground: false,
      authorization,
      shouldUseLegacyProtocol: true,
      onLegacyPreferenceChanged: callback,
    });
    expect(mockAttempts.map(({ options }) => options.versionNegotiation)).toEqual([
      { mode: 'legacy' },
      { mode: 'auto', probe: { maxRetries: 0, timeoutMs: 15_000 } },
    ]);
    expect(callback).toHaveBeenCalledTimes(1);
    await client.close();
    expect(mockAttempts[0]!.close).toHaveBeenCalledTimes(1);
    expect(mockAttempts[1]!.close).toHaveBeenCalledTimes(1);
  });

  it('retains both failures without repeating a failed preferred handshake', async () => {
    const legacyError = new Error('legacy is no longer supported');
    const negotiationError = new SdkError(SdkErrorCode.EraNegotiationFailed, 'probe failed');
    mockConnect.mockRejectedValueOnce(legacyError).mockRejectedValueOnce(negotiationError);
    const callback = jest.fn();
    const error = await createRemoteMcpClient({
      config: { endpointUrl },
      signal: new AbortController().signal,
      foreground: false,
      authorization,
      shouldUseLegacyProtocol: true,
      onLegacyPreferenceChanged: callback,
    }).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(McpLegacyFallbackError);
    expect(error).toMatchObject({ negotiationError, cause: legacyError });
    expect(mockAttempts).toHaveLength(2);
    expect(callback.mock.calls).toEqual([[false]]);
    expect(mockAttempts[0]!.close).toHaveBeenCalledTimes(1);
    expect(mockAttempts[1]!.close).toHaveBeenCalledTimes(1);
  });

  it.each([
    new McpAuthorizationError('reauthorize'),
    new McpRedirectError('https://elsewhere.example/mcp'),
    Object.assign(new Error('cancelled'), { name: 'AbortError' }),
    new SdkError(SdkErrorCode.RequestTimeout, 'timeout'),
    new SdkHttpError(SdkErrorCode.ClientHttpAuthentication, 'unauthorized', { status: 401 }),
    new SdkHttpError(SdkErrorCode.ClientHttpForbidden, 'forbidden', { status: 403 }),
  ])('does not probe after a preferred legacy connection fails with %s', async (failure) => {
    mockConnect.mockRejectedValueOnce(failure);
    const callback = jest.fn();
    await expect(
      createRemoteMcpClient({
        config: { endpointUrl },
        signal: new AbortController().signal,
        foreground: false,
        authorization,
        shouldUseLegacyProtocol: true,
        onLegacyPreferenceChanged: callback,
      }),
    ).rejects.toBe(failure);
    expect(mockAttempts).toHaveLength(1);
    expect(mockAttempts[0]!.options.versionNegotiation).toEqual({ mode: 'legacy' });
    expect(callback).not.toHaveBeenCalled();
  });

  it('does not retry an SDK timeout', async () => {
    mockConnect.mockRejectedValueOnce(new SdkError(SdkErrorCode.RequestTimeout, 'timeout'));
    await expect(open()).rejects.toMatchObject({ code: SdkErrorCode.RequestTimeout });
    expect(mockAttempts).toHaveLength(1);
  });

  it('routes tool and prompt list changes to one catalog refresh only while active', async () => {
    const onCatalogChanged = jest.fn();
    const client = await createRemoteMcpClient({
      config: { endpointUrl },
      signal: new AbortController().signal,
      foreground: true,
      authorization,
      onCatalogChanged,
    });
    const handlers = mockOptions.listChanged as Record<'tools' | 'prompts', { onChanged(): void }>;
    handlers.prompts.onChanged();
    handlers.tools.onChanged();
    expect(onCatalogChanged).toHaveBeenCalledTimes(2);
    client.setForeground?.(false);
    handlers.prompts.onChanged();
    await client.close();
    handlers.prompts.onChanged();
    expect(onCatalogChanged).toHaveBeenCalledTimes(2);
  });

  it.each(['{}', '{', 'null', '[]', '42'])(
    'reads bounded JSON with the React Native Response implementation for body %s',
    async (body) => {
      const client = await open();
      const encoded = new TextEncoder().encode(JSON.stringify({ name: 'Cherry 验收' }));
      mockExpoFetch.mockResolvedValue(
        streamingResponse(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoded.slice(0, encoded.length - 3));
              controller.enqueue(encoded.slice(encoded.length - 3));
              controller.close();
            },
          }),
          'application/json',
        ),
      );
      const originalResponse = globalThis.Response;
      globalThis.Response = jest.requireActual('whatwg-fetch').Response;
      try {
        const response = await mockTransport.fetch(endpointUrl, { method: 'POST', body });
        await expect(response.json()).resolves.toEqual({ name: 'Cherry 验收' });
      } finally {
        globalThis.Response = originalResponse;
        await client.close();
      }
    },
  );

  it('keeps native SSE streaming with the React Native Response implementation', async () => {
    const client = await open();
    const event = 'data: {"jsonrpc":"2.0","id":1,"result":{}}\n\n';
    mockExpoFetch.mockResolvedValue(
      streamingResponse(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(event));
            controller.close();
          },
        }),
        'text/event-stream',
      ),
    );
    const originalResponse = globalThis.Response;
    globalThis.Response = jest.requireActual('whatwg-fetch').Response;
    try {
      const response = await mockTransport.fetch(endpointUrl, { method: 'POST', body: '{}' });
      const reader = response.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(event);
      await reader.cancel();
      reader.releaseLock();
    } finally {
      globalThis.Response = originalResponse;
      await client.close();
    }
  });

  it.each(['application/json', 'text/event-stream'])(
    'rejects oversized %s responses and cancels the native stream',
    async (contentType) => {
      const client = await open();
      let canceled!: () => void;
      const cancellation = new Promise<void>((resolve) => {
        canceled = resolve;
      });
      const cancel = jest.fn(() => canceled());
      mockExpoFetch.mockResolvedValue(
        streamingResponse(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(16 * 1024 * 1024 + 1));
            },
            cancel,
          }),
          contentType,
        ),
      );
      await expect(
        (async () => {
          const response = await mockTransport.fetch(endpointUrl, { method: 'POST', body: '{}' });
          await response.body!.getReader().read();
        })(),
      ).rejects.toThrow('The MCP response exceeds the size limit.');
      await cancellation;
      expect(cancel).toHaveBeenCalledTimes(1);
      await client.close();
    },
  );

  it('omits only the output schema from the pinned definition without mutating discovery', async () => {
    const inputSchema = {
      type: 'object',
      properties: { key: { type: 'string', 'x-mcp-header': 'key' } },
    };
    const outputSchema = { type: 'object' };
    const definition = { ...mockTool, inputSchema, outputSchema };
    mockListResult = { tools: [definition] };
    const client = await open();
    await client.listTools();
    await client.callTool({
      name: 'write',
      args: {},
      options: { abortSignal: new AbortController().signal },
    });
    const pinned = mockCall.mock.calls[0]![1].toolDefinition;
    expect(pinned).toStrictEqual({ name: 'write', inputSchema });
    expect(pinned.inputSchema).toBe(inputSchema);
    expect(definition.outputSchema).toBe(outputSchema);
    await client.close();
  });

  it('requests automatic protocol negotiation and pins the approved tool definition without an auth replay provider', async () => {
    const client = await open();
    await client.listTools();
    await client.callTool({
      name: 'write',
      args: {},
      options: { abortSignal: new AbortController().signal },
    });
    expect(mockOptions.versionNegotiation).toMatchObject({
      mode: 'auto',
      probe: { maxRetries: 0 },
    });
    expect(mockTransport.authProvider).toBeUndefined();
    expect(mockTransport.onInsufficientScope).toBe('throw');
    expect(mockCall).toHaveBeenCalledTimes(1);
    expect(mockCall.mock.calls[0]![1]).toMatchObject({ toolDefinition: mockTool });
    // A server hint cannot make the phone revalidate more often than the floor.
    expect(client.catalogExpiresAt).toBeGreaterThan(Date.now() + 4 * 60 * 1000);
    await client.close();
  });

  it('leaves same-origin redirects to the transport and refuses to follow one to another origin', async () => {
    const client = await open();
    expect(mockTransport.requestInit).toEqual({ headers: {} });
    mockExpoFetch.mockResolvedValue(
      new Response(null, { status: 307, headers: { location: '/mcp/' } }),
    );
    const canonical = await mockTransport.fetch(endpointUrl, {
      method: 'POST',
      body: '{}',
      redirect: 'manual',
    });
    expect(canonical.headers.get('location')).toBe('/mcp/');
    await expect(
      mockTransport.fetch('https://mcp.example/mcp/', { method: 'POST', body: '{}' }),
    ).resolves.toBeDefined();

    mockExpoFetch.mockResolvedValue(
      new Response(null, {
        status: 307,
        headers: { location: 'https://user:pass@elsewhere.example/mcp?token=secret#frag' },
      }),
    );
    const moved = await mockTransport
      .fetch(endpointUrl, { method: 'POST', body: '{}' })
      .catch((error: unknown) => error);
    expect(moved).toBeInstanceOf(McpRedirectError);
    expect((moved as McpRedirectError).location).toBe('https://elsewhere.example/mcp');
    await expect(
      mockTransport.fetch('https://elsewhere.example/mcp', { method: 'POST', body: '{}' }),
    ).rejects.toMatchObject({ code: 'configuration' });
    expect(mockExpoFetch).toHaveBeenCalledTimes(3);
    await client.close();
  });

  it('surfaces the boundary failure that version negotiation wrapped while connecting', async () => {
    const moved = new McpRedirectError('https://elsewhere.example/mcp');
    mockConnect.mockRejectedValueOnce(
      new Error('Version negotiation probe failed', { cause: moved }),
    );
    await expect(open()).rejects.toBe(moved);
  });

  it('recognizes failures that prove the server refused the call', () => {
    expect(classifyMcpCallRejection(new McpAuthorizationError('reauthorize'))).toMatchObject({
      failure: { code: 'mcp_tool_unavailable', retryable: false },
      staleCatalog: false,
    });
    expect(
      classifyMcpCallRejection(new McpRedirectError('https://elsewhere.example/mcp')),
    ).toMatchObject({
      failure: {
        code: 'mcp_tool_unavailable',
        message: expect.stringContaining('https://elsewhere.example/mcp'),
      },
    });
    expect(classifyMcpCallRejection(new ProtocolError(-32602, 'Unknown tool'))).toMatchObject({
      failure: { code: 'mcp_tool_call_failed', retryable: false },
      staleCatalog: true,
    });
    const http = (status: number) =>
      new SdkHttpError(SdkErrorCode.ClientHttpNotImplemented, 'failed', { status });
    expect(classifyMcpCallRejection(http(404))).toMatchObject({
      failure: { code: 'mcp_tool_call_failed', retryable: true },
      staleCatalog: false,
    });
    // A server error or a dropped socket can follow a call that already ran.
    expect(classifyMcpCallRejection(http(502))).toBeUndefined();
    expect(classifyMcpCallRejection(new ProtocolError(-32603, 'Internal error'))).toBeUndefined();
    expect(classifyMcpCallRejection(new Error('socket closed'))).toBeUndefined();
  });

  it('rejects a token once without repeating the HTTP write', async () => {
    const client = await open();
    authorization.token.mockResolvedValue('private-token');
    mockExpoFetch.mockResolvedValue(new Response(null, { status: 401 }));
    await expect(
      mockTransport.fetch(endpointUrl, { method: 'POST', body: '{}' }),
    ).rejects.toMatchObject({ code: 'reauthorize' });
    expect(mockExpoFetch).toHaveBeenCalledTimes(1);
    expect(authorization.rejected).toHaveBeenCalledTimes(1);
    await client.close();
  });

  it('only opens elicitation while an initiating operation is active', async () => {
    const elicit = jest.fn(async () => ({
      action: 'accept' as const,
      content: { name: 'Cherry' },
    }));
    const client = await open(elicit);
    const request = { params: { mode: 'form' } };
    const context = { mcpReq: { signal: new AbortController().signal } };
    await expect(mockHandler(request, context)).resolves.toEqual({ action: 'cancel' });
    expect(elicit).not.toHaveBeenCalled();
    await client.listTools();
    mockCall.mockImplementation(async () => {
      await expect(mockHandler(request, context)).resolves.toMatchObject({ action: 'accept' });
      return { content: [] };
    });
    await client.callTool({
      name: 'write',
      args: {},
      options: { abortSignal: new AbortController().signal },
    });
    await expect(mockHandler(request, context)).resolves.toEqual({ action: 'cancel' });
    expect(elicit).toHaveBeenCalledTimes(1);
    await client.close();
  });

  it('forwards cursor params across multi-page listTools and preserves tools from earlier pages', async () => {
    const page1Tool = { name: 'page_1_tool', inputSchema: { type: 'object' } };
    const page2Tool = { name: 'page_2_tool', inputSchema: { type: 'object' } };
    const page3Tool = { name: 'page_3_tool', inputSchema: { type: 'object' } };
    mockListTools.mockImplementation(async (params?: { cursor?: string }) => {
      if (!params?.cursor) return { tools: [page1Tool], nextCursor: 'cursor-2', ttlMs: 1_800_000 };
      if (params.cursor === 'cursor-2')
        return { tools: [page2Tool], nextCursor: 'cursor-3', ttlMs: 60_000 };
      if (params.cursor === 'cursor-3') return { tools: [page3Tool] };
      throw new Error(`Unexpected cursor ${params.cursor}`);
    });
    const client = await open();
    const signal = new AbortController().signal;

    const page1 = await client.listTools({ options: { signal } });
    const expiresAfterPage1 = client.catalogExpiresAt;
    const page2 = await client.listTools({
      params: { cursor: page1.nextCursor },
      options: { signal },
    });
    const page3 = await client.listTools({
      params: { cursor: page2.nextCursor },
      options: { signal },
    });

    expect(page1.tools.map((t) => t.name)).toEqual(['page_1_tool']);
    expect(page2.tools.map((t) => t.name)).toEqual(['page_2_tool']);
    expect(page3.tools.map((t) => t.name)).toEqual(['page_3_tool']);
    expect(mockListTools.mock.calls).toEqual([
      [undefined, { signal, cacheMode: 'refresh' }],
      [{ cursor: 'cursor-2' }, { signal, cacheMode: 'refresh' }],
      [{ cursor: 'cursor-3' }, { signal, cacheMode: 'refresh' }],
    ]);
    // Later pages cannot replace the catalog TTL, even if they have a different hint.
    expect(client.catalogExpiresAt).toBe(expiresAfterPage1);

    // Tools from all pages remain callable with their pinned definitions.
    await client.callTool({ name: 'page_1_tool', args: {}, options: { abortSignal: signal } });
    await client.callTool({ name: 'page_3_tool', args: {}, options: { abortSignal: signal } });
    expect(mockCall.mock.calls[0]![1]).toMatchObject({ toolDefinition: page1Tool });
    expect(mockCall.mock.calls[1]![1]).toMatchObject({ toolDefinition: page3Tool });

    // A fresh first-page refresh (no cursor) clears stale tools from the prior listing.
    mockListTools.mockResolvedValueOnce({ tools: [page2Tool] });
    await client.listTools({ options: { signal } });
    await expect(
      client.callTool({ name: 'page_1_tool', args: {}, options: { abortSignal: signal } }),
    ).rejects.toMatchObject({ code: 'mcp_tool_unavailable' });
    await client.close();
  });
});
