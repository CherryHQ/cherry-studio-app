import type { RuntimeTool, RuntimeWebTools } from '../types';
import type { WEB_FAILURE_GROUP } from '../webFailureGroup';

/** The wire protocol of a provider's native web tools: request shape, metadata and replay. */
export type PiWebDialect =
  | 'deepseek-chat'
  | 'deepseek-messages'
  | 'deepseek-responses'
  | 'openai-responses'
  | 'openai-preview'
  | 'xai'
  | 'anthropic'
  | 'qwen-anthropic'
  | 'google'
  | 'zhipu'
  | 'dashscope'
  | 'dashscope-responses'
  | 'qwencloud'
  | 'openrouter'
  | 'perplexity';

export type PiNativeWebTools = {
  search: boolean;
  fetch: boolean;
  functionToolMixing: boolean;
  /** Absent when the endpoint has no reviewed adapter; the tools are then never offered. */
  dialect?: PiWebDialect;
  failureGroup?: string;
};

type WebToolRoute = 'client' | 'server' | 'none';
type WebToolCapability = 'search' | 'fetch';
export type PiWebToolRoutes = {
  search: WebToolRoute;
  fetch: WebToolRoute;
  nativeFailureGroup?: string;
  /** Minimal-mode requests opt out of any independently enabled endpoint search. */
  suppressImplicitSearch?: boolean;
};

const WEB_TOOL_NAMES = { search: 'web_search', fetch: 'web_fetch' } as const;
/**
 * Conservative fallback for a native endpoint of unknown identity.
 * Kept as a type-checked literal so Node ESM fixtures can import this module directly.
 */
export const PI_WEB_FAILURE_GROUP: typeof WEB_FAILURE_GROUP = 'web';

function isPiWebTool(tool: RuntimeTool, capability: WebToolCapability): boolean {
  return tool.ref.source === 'builtin' && tool.ref.capabilityId === WEB_TOOL_NAMES[capability];
}

function requiresNativeSearchForFetch(dialect: PiWebDialect | undefined): boolean {
  return (
    dialect === 'qwen-anthropic' || dialect === 'dashscope' || dialect === 'dashscope-responses'
  );
}

/** Native tools cannot bypass a per-call approval or the Host's capability deny-list. */
export function resolvePiWebToolRoutes(
  policy: RuntimeWebTools | undefined,
  native: PiNativeWebTools | undefined,
  tools: readonly RuntimeTool[],
  prioritizeSearch = false,
): PiWebToolRoutes {
  if (!policy) return { search: 'client', fetch: 'client' };
  const external = {
    search: tools.find((tool) => isPiWebTool(tool, 'search')),
    fetch: tools.find((tool) => isPiWebTool(tool, 'fetch')),
  };
  const client = {
    search:
      !!external.search && external.search.approval !== 'deny' && policy.clientSearchAvailable,
    fetch: !!external.fetch && external.fetch.approval !== 'deny' && policy.clientFetchAvailable,
  };
  const otherFunctionTools = tools.some(
    (tool) =>
      (tool.ref.source !== 'mcp' || tool.approval !== 'deny') &&
      !isPiWebTool(tool, 'search') &&
      !isPiWebTool(tool, 'fetch'),
  );
  const server = {
    search:
      policy.modelTools !== 'disabled' &&
      !!native?.search &&
      (!external.search || external.search.approval === 'auto'),
    fetch:
      policy.modelTools !== 'disabled' &&
      !!native?.fetch &&
      (!external.fetch || external.fetch.approval === 'auto'),
  };
  if (!native?.functionToolMixing && otherFunctionTools) {
    server.search = false;
    server.fetch = false;
  }
  const select = (capability: WebToolCapability): WebToolRoute =>
    policy.modelTools === 'preferred'
      ? server[capability]
        ? 'server'
        : client[capability]
          ? 'client'
          : 'none'
      : client[capability]
        ? 'client'
        : server[capability]
          ? 'server'
          : 'none';
  let search = select('search');
  let fetch = select('fetch');
  // These native fetch modes require search in the same request, subject to the same approval.
  if (requiresNativeSearchForFetch(native?.dialect) && fetch === 'server') {
    if (server.search && !(prioritizeSearch && search === 'client')) search = 'server';
    else fetch = client.fetch ? 'client' : 'none';
  }
  if (
    !native?.functionToolMixing &&
    ((search === 'server' && fetch === 'client') || (search === 'client' && fetch === 'server'))
  ) {
    const clientCoverage = Number(client.search) + Number(client.fetch);
    const serverCoverage = Number(server.search) + Number(server.fetch);
    const useServer = prioritizeSearch
      ? search === 'server'
      : serverCoverage > clientCoverage ||
        (serverCoverage === clientCoverage && policy.modelTools === 'preferred');
    search = useServer ? (server.search ? 'server' : 'none') : client.search ? 'client' : 'none';
    fetch = useServer ? (server.fetch ? 'server' : 'none') : client.fetch ? 'client' : 'none';
  }
  return {
    search,
    fetch,
    ...((search === 'server' || fetch === 'server') && native?.failureGroup !== undefined
      ? { nativeFailureGroup: native.failureGroup }
      : {}),
  };
}

export function selectPiClientTools(
  tools: readonly RuntimeTool[],
  routes: PiWebToolRoutes,
): RuntimeTool[] {
  return tools.filter(
    (tool) =>
      (!isPiWebTool(tool, 'search') || routes.search === 'client') &&
      (!isPiWebTool(tool, 'fetch') || routes.fetch === 'client'),
  );
}

/** Bounds each request's search fees; a long server loop can still pause. */
const ANTHROPIC_MAX_USES = 5;
/** A fetched page returns with every later request, so it gets the external reader's page allowance. */
const ANTHROPIC_FETCH_CONTENT_TOKENS = 4_000;

/** Required by Qwen's Anthropic web-tool contract; preserve the caller's system/cache blocks. */
function qwenWebToolSystem(system: unknown): unknown {
  const identifier = 'x-anthropic-billing-header: cc_entrypoint=cli;';
  const blocks = typeof system === 'string' ? [{ type: 'text', text: system }] : system;
  const existing = Array.isArray(blocks) ? blocks : [];
  if (
    existing.some((block) => typeof block?.text === 'string' && block.text.includes(identifier))
  ) {
    return system;
  }
  return [{ type: 'text', text: identifier }, ...existing];
}

/** Native tools are injected only into conversation calls that permit tool use. */
export function applyPiWebTools(
  payload: unknown,
  dialect: PiWebDialect | undefined,
  routes: PiWebToolRoutes,
): unknown {
  const search = routes.search === 'server';
  // Credential fallback may narrow the preselected routes; never re-enable a forbidden search.
  const fetch = routes.fetch === 'server' && (search || !requiresNativeSearchForFetch(dialect));
  // Sonar otherwise searches even without a tool definition.
  const suppressSonarSearch = dialect === 'perplexity' && routes.suppressImplicitSearch && !search;
  if (!dialect || (!search && !fetch && !suppressSonarSearch)) return payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Pi produced an invalid provider request.');
  }
  const body = payload as Record<string, unknown>;
  const withTools = (...tools: Record<string, unknown>[]) => ({
    ...body,
    tools: [...(Array.isArray(body.tools) ? body.tools : []), ...tools],
  });
  switch (dialect) {
    case 'deepseek-chat':
    case 'deepseek-responses':
    case 'deepseek-messages':
      return withTools(
        ...(search
          ? [
              {
                type: 'deepseek_web_search',
                ...(dialect === 'deepseek-messages' ? { name: 'deepseek_web_search' } : {}),
              },
            ]
          : []),
        ...(fetch
          ? [
              {
                type: 'deepseek_read_url',
                ...(dialect === 'deepseek-messages' ? { name: 'deepseek_read_url' } : {}),
              },
            ]
          : []),
      );
    case 'openai-responses':
      return search ? withTools({ type: 'web_search' }) : payload;
    case 'dashscope-responses':
      return withTools({ type: 'web_search' }, ...(fetch ? [{ type: 'web_extractor' }] : []));
    case 'openai-preview':
      return search ? withTools({ type: 'web_search_preview' }) : payload;
    case 'xai':
      return search
        ? withTools(
            { type: 'web_search', enable_image_understanding: true },
            { type: 'x_search', enable_image_understanding: true },
          )
        : payload;
    case 'anthropic':
    case 'qwen-anthropic':
      return {
        ...withTools(
          ...(search
            ? [{ type: 'web_search_20250305', name: 'web_search', max_uses: ANTHROPIC_MAX_USES }]
            : []),
          ...(fetch
            ? [
                {
                  type: 'web_fetch_20250910',
                  name: 'web_fetch',
                  max_uses: ANTHROPIC_MAX_USES,
                  max_content_tokens: ANTHROPIC_FETCH_CONTENT_TOKENS,
                },
              ]
            : []),
        ),
        ...(fetch
          ? { betas: [...(Array.isArray(body.betas) ? body.betas : []), 'web-fetch-2025-09-10'] }
          : {}),
        ...(dialect === 'qwen-anthropic' ? { system: qwenWebToolSystem(body.system) } : {}),
      };
    case 'google': {
      const config = (body.config ?? {}) as Record<string, unknown>;
      const tools = Array.isArray(config.tools) ? config.tools : [];
      const toolConfig = (config.toolConfig ?? {}) as Record<string, unknown>;
      // Gemini 3 accepts functions beside native tools only when it also returns its
      // server-side tool parts, which the replay step sends back with their signatures.
      const mixed = tools.some(
        (tool) => (tool as { functionDeclarations?: unknown[] }).functionDeclarations?.length,
      );
      return {
        ...body,
        config: {
          ...config,
          tools: [
            ...tools,
            ...(search ? [{ googleSearch: {} }] : []),
            ...(fetch ? [{ urlContext: {} }] : []),
          ],
          ...(mixed
            ? {
                toolConfig: {
                  functionCallingConfig: { mode: 'VALIDATED' },
                  ...toolConfig,
                  includeServerSideToolInvocations: true,
                },
              }
            : {}),
        },
      };
    }
    case 'zhipu':
      return search
        ? withTools({
            type: 'web_search',
            web_search: { enable: true, search_engine: 'search_pro', search_result: true },
          })
        : payload;
    case 'dashscope':
      return {
        ...body,
        enable_search: true,
        // Chat enables the extractor through the search strategy; its tools are functions.
        search_options: {
          enable_source: true,
          ...(fetch
            ? { search_strategy: 'agent_max' }
            : /qwen3-max|omni|qwen3-vl/.test(String(body.model))
              ? { search_strategy: 'agent' }
              : {}),
        },
      };
    case 'qwencloud':
      return search
        ? {
            ...body,
            enable_search: true,
            search_options: {
              // Mobile offers the capability without forcing a lookup on every request.
              ...(/qwen3[.-]8-omni-flash|qwen3[.-]7-(?:max|plus|flash)|qwen3[.-][56]-(?:plus|flash)|qwen3-max/.test(
                String(body.model),
              )
                ? { search_strategy: 'agent' }
                : {}),
            },
          }
        : payload;
    case 'openrouter':
      return search ? withTools({ type: 'openrouter:web_search' }) : payload;
    case 'perplexity':
      return suppressSonarSearch ? { ...body, disable_search: true } : payload;
  }
}

/** A started provider search is substantive even before the first answer token. */
export function isPiNativeWebActivity(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const event = value as Record<string, unknown>;
  const choice = (Array.isArray(event.choices) ? event.choices[0] : undefined) as
    | {
        server_tool_event?: { type?: string };
        delta?: { server_tool_calls?: unknown[] };
      }
    | undefined;
  if (
    choice?.server_tool_event?.type === 'call_started' ||
    choice?.server_tool_event?.type === 'call_completed' ||
    choice?.delta?.server_tool_calls?.length
  )
    return true;
  if (
    typeof event.type === 'string' &&
    /^response\.(?:web_search|x_search|web_extractor)_call\./.test(event.type)
  )
    return true;
  const item = (event.item ?? event.content_block) as { type?: string } | undefined;
  if (
    item?.type === 'web_search_call' ||
    item?.type === 'x_search_call' ||
    item?.type === 'web_extractor_call' ||
    item?.type === 'server_tool_use' ||
    item?.type === 'web_search_tool_result' ||
    item?.type === 'web_fetch_tool_result'
  )
    return true;
  // Chat Completions hosts report a finished search beside the first answer chunks.
  if (
    (Array.isArray(event.web_search) && event.web_search.length) ||
    (Array.isArray(event.citations) && event.citations.length) ||
    (Array.isArray(event.search_results) && event.search_results.length) ||
    (event.search_info as { search_results?: unknown[] } | undefined)?.search_results?.length
  )
    return true;
  const candidate = (
    event.candidates as
      | {
          content?: { parts?: { toolCall?: unknown }[] };
          groundingMetadata?: {
            groundingChunks?: unknown[];
            webSearchQueries?: unknown[];
            searchEntryPoint?: unknown;
          };
          urlContextMetadata?: { urlMetadata?: unknown[] };
        }[]
      | undefined
  )?.[0];
  return !!(
    candidate?.content?.parts?.some((part) => part.toolCall) ||
    candidate?.groundingMetadata?.groundingChunks?.length ||
    candidate?.groundingMetadata?.webSearchQueries?.length ||
    candidate?.groundingMetadata?.searchEntryPoint ||
    candidate?.urlContextMetadata?.urlMetadata?.length
  );
}
