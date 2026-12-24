import {
  Client,
  InsufficientScopeError,
  ProtocolError,
  ProtocolErrorCode,
  SdkHttpError,
  SdkError,
  SdkErrorCode,
  StreamableHTTPClientTransport,
  type ListToolsResult,
  type McpSubscription,
  type Tool,
} from '@modelcontextprotocol/client';
import Constants from 'expo-constants';
import { fetch as expoFetch } from 'expo/fetch';

import type { PluginClient } from '@/backend/services/builtInMcp';
import type { McpOAuthRuntime } from '@/backend/services/mcp';
import {
  McpAuthorizationError,
  McpLegacyFallbackError,
  McpRedirectError,
  type McpConnectionConfig,
  type McpProtocolInfo,
} from '@/shared/contracts/mcp';
import { normalizeMcpHeaders } from '@/shared/utils/mcpConnectionConfig';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import { McpRuntimeToolError } from './mcpRuntimeAdapter';

/** A catalog is revalidated on use at most this often; push notifications cover faster changes. */
const MIN_CATALOG_TTL_MS = 5 * 60 * 1000;
const MAX_CATALOG_TTL_MS = 60 * 60 * 1000;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/** The transport's own same-origin rule: one origin, or its https form on default ports. */
function isWithinOrigin(from: URL, to: URL): boolean {
  if (from.protocol === to.protocol && from.host === to.host) return true;
  return (
    from.protocol === 'http:' &&
    to.protocol === 'https:' &&
    from.hostname === to.hostname &&
    !from.port &&
    !to.port
  );
}

/** Version negotiation wraps what the fetch boundary threw; callers match on the original. */
function boundaryError(error: unknown): unknown {
  for (let current = error, depth = 0; current instanceof Error && depth < 4; depth += 1) {
    if (current instanceof McpAuthorizationError || current instanceof McpRedirectError)
      return current;
    current = current.cause;
  }
  return error;
}

/**
 * A failure that proves the server refused the call without running it, as the exact error
 * the model should see. `staleCatalog` marks a refusal of the tool or its arguments, which
 * the cached catalog may no longer describe.
 */
export function classifyMcpCallRejection(
  error: unknown,
): { failure: McpRuntimeToolError; staleCatalog: boolean } | undefined {
  if (error instanceof McpAuthorizationError)
    return {
      failure: new McpRuntimeToolError(
        'mcp_tool_unavailable',
        'The MCP connection must be authorized again before this tool can run.',
        false,
      ),
      staleCatalog: false,
    };
  if (error instanceof McpRedirectError)
    return {
      failure: new McpRuntimeToolError(
        'mcp_tool_unavailable',
        `The MCP server moved to ${error.location}. The user must update the connection address.`,
        false,
      ),
      staleCatalog: false,
    };
  if (
    ProtocolError.isInstance(error) &&
    (error.code === ProtocolErrorCode.InvalidParams ||
      error.code === ProtocolErrorCode.MethodNotFound)
  )
    return {
      failure: new McpRuntimeToolError(
        'mcp_tool_call_failed',
        `The MCP server rejected the call: ${error.message.slice(0, 500)}`,
        false,
      ),
      staleCatalog: true,
    };
  // An HTTP client error answers the request itself, such as an expired session.
  if (
    SdkHttpError.isInstance(error) &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408
  )
    return {
      failure: new McpRuntimeToolError(
        'mcp_tool_call_failed',
        'The MCP server refused the request. The tool did not run.',
        true,
      ),
      staleCatalog: false,
    };
  return undefined;
}

/** Optional protocol features do not burden the bundled, tool-only API adapters. */
export type McpRuntimeClient = Pick<
  PluginClient,
  'serverInfo' | 'listTools' | 'close' | 'discoveryWarnings'
> & {
  listResources?: Client['listResources'];
  listResourceTemplates?: Client['listResourceTemplates'];
  readResource?: Client['readResource'];
  listPrompts?: Client['listPrompts'];
  getPrompt?: Client['getPrompt'];
  readonly protocolInfo?: McpProtocolInfo;
  readonly catalogExpiresAt?: number;
  setForeground?(active: boolean): void;
};

/** One SDK instance per connection/grant; no cache is shared across authorities. */
type RemoteMcpClientInput = {
  config: McpConnectionConfig;
  signal: AbortSignal;
  foreground: boolean;
  elicit?: (
    params: unknown,
    signal: AbortSignal,
  ) => Promise<import('@/shared/contracts/mcpInteraction').McpElicitationResponse>;
  authorization: Pick<McpOAuthRuntime, 'token' | 'rejected'>;
  onCatalogChanged?: () => void;
  shouldUseLegacyProtocol?: boolean;
  onLegacyPreferenceChanged?: (shouldUseLegacyProtocol: boolean) => void;
};

type RemoteMcpRuntimeClient = McpRuntimeClient & {
  callTool: (input: {
    name: string;
    args: Record<string, unknown>;
    options: { abortSignal: AbortSignal };
  }) => Promise<unknown>;
};

export async function createRemoteMcpClient(
  input: RemoteMcpClientInput,
): Promise<RemoteMcpRuntimeClient> {
  input.signal.throwIfAborted();
  const shouldUseLegacyProtocol = input.shouldUseLegacyProtocol === true;
  try {
    return await connectRemoteMcpClient(input, shouldUseLegacyProtocol ? 'legacy' : 'auto');
  } catch (error) {
    if (
      isNonRetryableConnectionError(error, input.signal) ||
      (!shouldUseLegacyProtocol &&
        (!SdkError.isInstance(error) || error.code !== SdkErrorCode.EraNegotiationFailed))
    )
      throw error;
    // Forget a failed preference even if the fresh negotiation also fails.
    if (shouldUseLegacyProtocol) input.onLegacyPreferenceChanged?.(false);
    let client: RemoteMcpRuntimeClient;
    try {
      client = await connectRemoteMcpClient(input, shouldUseLegacyProtocol ? 'auto' : 'legacy');
    } catch (retryError) {
      if (isNonRetryableConnectionError(retryError, input.signal)) throw retryError;
      throw new McpLegacyFallbackError(
        shouldUseLegacyProtocol ? retryError : error,
        shouldUseLegacyProtocol ? error : retryError,
      );
    }
    if (input.signal.aborted) {
      await client.close().catch(() => undefined);
      input.signal.throwIfAborted();
    }
    try {
      if (!shouldUseLegacyProtocol) input.onLegacyPreferenceChanged?.(true);
    } catch (publicationError) {
      await client.close().catch(() => undefined);
      throw publicationError;
    }
    return client;
  }
}

function isNonRetryableConnectionError(error: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted ||
    error instanceof McpAuthorizationError ||
    error instanceof InsufficientScopeError ||
    error instanceof McpRedirectError ||
    (error instanceof Error && error.name === 'AbortError') ||
    // Legacy handshakes use ClientHttpNotImplemented for ordinary 401/403 replies.
    (SdkHttpError.isInstance(error) && (error.status === 401 || error.status === 403)) ||
    (SdkError.isInstance(error) &&
      [
        SdkErrorCode.RequestTimeout,
        SdkErrorCode.ClientHttpAuthentication,
        SdkErrorCode.ClientHttpForbidden,
      ].includes(error.code))
  );
}

async function connectRemoteMcpClient(
  input: RemoteMcpClientInput,
  mode: 'auto' | 'legacy',
): Promise<RemoteMcpRuntimeClient> {
  input.signal.throwIfAborted();
  let foreground = input.foreground;
  let closed = false;
  let eventsAbort = new AbortController();
  let subscription: McpSubscription | undefined;
  let subscriptionPending = false;
  let subscriptionGeneration = 0;
  let catalogExpiresAt = 0;
  let interactiveRequests = 0;
  const interactive = async <T>(operation: () => Promise<T>): Promise<T> => {
    interactiveRequests += 1;
    try {
      return await operation();
    } finally {
      interactiveRequests -= 1;
    }
  };
  // Tools and prompts form one catalog with one refresh path.
  const catalogChanged = () => {
    catalogExpiresAt = 0;
    if (foreground && !closed) input.onCatalogChanged?.();
  };
  const connectionAbort = new AbortController();
  const tools = new Map<string, Tool>();
  const client = new Client(
    { name: 'Cherry Studio', version: Constants.expoConfig?.version ?? 'unknown' },
    {
      versionNegotiation:
        mode === 'auto'
          ? { mode: 'auto', probe: { maxRetries: 0, timeoutMs: 15_000 } }
          : { mode: 'legacy' },
      capabilities: {
        extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } },
        ...(input.elicit ? { elicitation: { form: {}, url: {} } } : {}),
      },
      inputRequired: { autoFulfill: Boolean(input.elicit), maxRounds: 8 },
      // Cherry owns refresh, persistence, and the immutable catalog used by each turn.
      listChanged: {
        tools: { autoRefresh: false, onChanged: catalogChanged },
        prompts: { autoRefresh: false, onChanged: catalogChanged },
      },
    },
  );
  if (input.elicit)
    client.setRequestHandler('elicitation/create', async (request, context) =>
      // The connection can outlive the operation that opened it; the owner scopes the question.
      interactiveRequests > 0
        ? input.elicit!(request.params, context.mcpReq.signal)
        : { action: 'cancel' as const },
    );
  const endpoint = new URL(input.config.endpointUrl);
  // The transport follows a redirect that stays within the endpoint's origin and keeps the
  // method, which is how servers canonicalize a path. Nothing here leaves that origin.
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: normalizeMcpHeaders(input.config.headers) },
    // Do not give the transport an authProvider: its 401 recovery can replay a write.
    onInsufficientScope: 'throw',
    reconnectionOptions: {
      maxRetries: 0,
      initialReconnectionDelay: 1000,
      maxReconnectionDelay: 1000,
      reconnectionDelayGrowFactor: 1,
    },
    fetch: async (url, init) => {
      if (init?.method === 'GET' && !foreground) return new Response(null, { status: 405 });
      const signal = AbortSignal.any([
        connectionAbort.signal,
        ...(init?.signal ? [init.signal] : []),
      ]);
      if (!isWithinOrigin(endpoint, new URL(String(url))))
        throw new McpAuthorizationError('configuration');
      const token = await input.authorization.token(input.config, signal);
      const headers = new Headers(init?.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      const request = { ...init, headers, signal };
      let response: Response;
      if (init?.method === 'GET') {
        response = await expoFetch(url as string, {
          ...request,
          signal: AbortSignal.any([eventsAbort.signal, signal]),
        });
      } else {
        response = await expoFetch(url as string, request);
      }
      if (
        token &&
        (response.status === 401 ||
          (response.status === 403 &&
            response.headers.get('www-authenticate')?.includes('insufficient_scope')))
      ) {
        await input.authorization.rejected(input.config, token, response);
        await response.body?.cancel().catch(() => undefined);
        throw new McpAuthorizationError('reauthorize');
      }
      const location =
        response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
      if (location) {
        const target = new URL(location, String(url));
        if (!isWithinOrigin(endpoint, target)) {
          await response.body?.cancel().catch(() => undefined);
          target.username = target.password = target.search = target.hash = '';
          throw new McpRedirectError(target.href);
        }
      }
      const json = typeof init?.body === 'string' ? safeParseJson(init.body) : undefined;
      const method =
        json?.ok &&
        json.value !== null &&
        typeof json.value === 'object' &&
        !Array.isArray(json.value) &&
        'method' in json.value
          ? json.value.method
          : undefined;
      // Subscriptions are long-lived streams; ordinary RPC responses have a total byte budget.
      if (!response.body || init?.method === 'GET' || method === 'subscriptions/listen')
        return response;
      let bytes = 0;
      const body = response.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            bytes += chunk.byteLength;
            if (bytes > MAX_RESPONSE_BYTES)
              throw new Error('The MCP response exceeds the size limit.');
            controller.enqueue(chunk);
          },
        }),
      );
      // React Native's Response constructor stringifies streams instead of consuming them.
      if (response.ok && response.headers.get('content-type')?.includes('text/event-stream')) {
        Object.defineProperty(response, 'body', { value: body });
        return response;
      }
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let text = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
      } finally {
        reader.releaseLock();
      }
      return new Response([204, 205, 304].includes(response.status) ? null : text, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    },
  });

  const stopSubscription = () => {
    subscriptionGeneration += 1;
    const current = subscription ?? client.autoOpenedSubscription;
    subscription = undefined;
    void current?.close().catch(() => undefined);
  };
  const startSubscription = () => {
    const capabilities = client.getServerCapabilities();
    if (
      closed ||
      !foreground ||
      subscription ||
      subscriptionPending ||
      client.getProtocolEra() !== 'modern' ||
      (!capabilities?.tools?.listChanged && !capabilities?.prompts?.listChanged)
    )
      return;
    const generation = subscriptionGeneration;
    subscriptionPending = true;
    void client
      .listen(
        {
          ...(capabilities?.tools?.listChanged ? { toolsListChanged: true } : {}),
          ...(capabilities?.prompts?.listChanged ? { promptsListChanged: true } : {}),
        },
        { timeout: 15_000 },
      )
      .then((value) => {
        if (closed || !foreground || generation !== subscriptionGeneration) {
          void value.close().catch(() => undefined);
        } else {
          subscription = value;
          void value.closed.then(() => {
            if (subscription === value) subscription = undefined;
          });
        }
      })
      .catch(() => {
        // TTL reconciliation remains available when the server cannot keep a stream open.
      })
      .finally(() => {
        subscriptionPending = false;
        if (generation !== subscriptionGeneration && foreground && !closed) startSubscription();
      });
  };

  try {
    await client.connect(transport, { signal: input.signal, timeout: 15_000 });
    input.signal.throwIfAborted();
    subscription = client.autoOpenedSubscription;
    const opened = subscription;
    if (opened)
      void opened.closed.then(() => {
        if (subscription === opened) subscription = undefined;
      });
    if (!foreground) stopSubscription();
    input.signal.throwIfAborted();
  } catch (error) {
    closed = true;
    connectionAbort.abort();
    eventsAbort.abort();
    await client.close().catch(() => undefined);
    throw boundaryError(error);
  }
  const serverInfo = client.getServerVersion();
  if (!serverInfo) {
    await client.close();
    throw new Error('The MCP server did not return its identity.');
  }
  const capabilities = client.getServerCapabilities();
  return {
    serverInfo,
    listResources: client.listResources.bind(client),
    listResourceTemplates: client.listResourceTemplates.bind(client),
    readResource: (...args) => interactive(() => client.readResource(...args)),
    listPrompts: client.listPrompts.bind(client),
    getPrompt: (...args) => interactive(() => client.getPrompt(...args)),
    protocolInfo: {
      version: transport.protocolVersion ?? '',
      tools: Boolean(capabilities?.tools),
      resources: Boolean(capabilities?.resources),
      prompts: Boolean(capabilities?.prompts),
    },
    get catalogExpiresAt() {
      return catalogExpiresAt;
    },
    setForeground(active) {
      foreground = active;
      if (!active) {
        eventsAbort.abort();
        stopSubscription();
      } else {
        eventsAbort = new AbortController();
        startSubscription();
      }
    },
    async listTools(options): Promise<ListToolsResult> {
      const result = capabilities?.tools
        ? await client.listTools(options?.params, { ...options?.options, cacheMode: 'refresh' })
        : { tools: [] };
      const isInitialPage = options?.params?.cursor === undefined;
      if (isInitialPage) {
        tools.clear();
        const hintedTtl =
          'ttlMs' in result && typeof result.ttlMs === 'number' ? result.ttlMs : undefined;
        catalogExpiresAt =
          Date.now() +
          Math.max(
            MIN_CATALOG_TTL_MS,
            Math.min(hintedTtl ?? MIN_CATALOG_TTL_MS, MAX_CATALOG_TTL_MS),
          );
      }
      for (const tool of result.tools) tools.set(tool.name, tool);
      return result;
    },
    async callTool({ name, args, options }) {
      const toolDefinition = tools.get(name);
      if (!toolDefinition)
        throw new McpRuntimeToolError(
          'mcp_tool_unavailable',
          'The MCP tool is no longer available.',
          false,
        );
      // A server may have already executed a write when its result diverges from outputSchema.
      let pinnedDefinition = toolDefinition;
      if (toolDefinition.outputSchema !== undefined) {
        const { outputSchema: _ignored, ...rest } = toolDefinition;
        pinnedDefinition = rest;
      }
      return interactive(() =>
        client.callTool(
          { name, arguments: args },
          {
            signal: options.abortSignal,
            timeout: input.elicit ? 10 * 60 * 1000 : 60_000,
            // A pinned definition also disables the SDK's HEADER_MISMATCH refresh-and-retry path.
            toolDefinition: pinnedDefinition,
          },
        ),
      );
    },
    async close() {
      closed = true;
      connectionAbort.abort();
      eventsAbort.abort();
      stopSubscription();
      await client.close();
    },
  };
}
