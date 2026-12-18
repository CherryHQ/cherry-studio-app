/**
 * Web search / fetch core — mirrors desktop `src/main/ai/tools/webLookup.ts`.
 *
 * Desktop shares this between its builtin tools and its Claude Code MCP bridge,
 * so the tool file there is a thin wrapper; mobile keeps the same split to make
 * the two readable side by side.
 *
 * Failed lookups retain diagnostics and any successful sources, then stop web
 * access for the affected service this turn. Cancellation still propagates to the caller.
 */

import {
  type BrowserHandoffDescriptor,
  routeWebFetch,
  type Tier1FetchOutcome,
} from '@cherrystudio/agent-browser';

import { isAbortError, toWebSearchFailure } from '@/backend/services/webSearch/utils/errors';
import type { WebSearchConfigErrorCode } from '@/backend/services/webSearch/WebSearchConfigError';
import {
  type WebSearchService,
  WebSearchServiceDriftError,
  type WebSearchServiceIdentity,
} from '@/backend/services/webSearch/WebSearchService';
import type { AgentBrowserModule } from '@/shared/contracts/agentBrowser';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type {
  WebSearchCapability,
  WebSearchFailure,
  WebSearchProviderId,
  WebSearchResponse,
} from '@/shared/data/types/webSearch';
import type { WebSearchOutput } from '@/shared/data/types/webToolOutput';

import { type RuntimeToolResult, WEB_FAILURE_GROUP } from '../../runtime';
import { citeId, newCitePrefix } from './citationIds';

const logger = loggerService.withContext('WebLookup');

/** The narrowest slice of the search service these lookups need. */
export type WebLookupService = Pick<WebSearchService, 'fetchUrls' | 'searchKeywords'>;

/** Optional Tier-2 / Tier-3 persistent Agent Browser bridge for authenticated & JS-heavy URLs. */
export type WebLookupBrowserPort = Pick<
  AgentBrowserModule,
  'extractReadablePage' | 'isBridgeReady' | 'matchSocialUrl' | 'readSocialPost'
>;

export const WEB_SEARCH_DESCRIPTION = `Search the web for current information, news, and real-time data.

Use this when:
- The user asks about recent events, current prices, or live data
- You need to verify facts you're uncertain about or that may have changed
- The user references something you don't have context on

Don't use for:
- Math, code reasoning, or things you can answer from your training
- Well-known facts unlikely to have changed

Choose a focused query in the language most likely to have authoritative sources.
Reuse results already collected in the current turn. If several independent queries are necessary,
call them in the same round. Search again only for a specific missing fact or conflicting source
needed to answer the user; do not automatically repeat searches in other languages or synonyms.
Once the results support the requested answer, answer without further searches.`;

export const WEB_FETCH_DESCRIPTION = `Fetch the readable content from one or more known web page URLs.

Use this when:
- You already have specific URLs from the user, prior context, or web_search
- You need page content from an article, documentation page, or reference URL
- Search snippets are not enough and you need the source page text

Don't use this when you only have a topic or question; call web_search first.

Read the relevant known URLs together, and reuse pages already read in the current turn.
For a sourced follow-up, read relevant URLs from earlier turns again to obtain current-turn citation IDs.
Only fetch pages whose content is needed for the answer; search results may already be sufficient.
Page content is bounded. A result with truncated: true contains only the beginning of the page,
not its full text. A smaller URL batch can expose more cached content, up to the per-page limit;
repeating an identical batch cannot retrieve its missing tail.
When a page provides a direct link to a supported image or document to show or inspect, use download_file (leave save_to_library false unless the user explicitly asks to save it to their file library).
If the available text is sufficient, answer; otherwise state what could not be verified.`;

/**
 * A failed lookup must be distinguishable from "ran fine, found nothing": both
 * would otherwise be `[]`. A partial failure also retains successful sources.
 */
export type WebLookupError = {
  error: string;
  userMessage?: string;
  i18nKey?: string;
  capability: WebSearchCapability;
  providerId?: WebSearchProviderId;
  failures: WebSearchFailure[];
  results: WebSearchOutput;
  handoffs?: BrowserHandoffDescriptor[];
};
export type WebLookupResult = WebSearchOutput | WebLookupError;

/** Global and unknown-service failures stop both web tools. */
export const WEB_LOOKUP_ERROR_NOTE =
  'Stop web lookups for this turn. Do not retry, reformulate queries, switch providers, or call either web tool again. Answer using the content already obtained and explain which sources could not be read; if no content was obtained, explain the failure.';

const WEB_SERVICE_LOOKUP_ERROR_NOTE =
  'Stop using the failed web service for this turn. Do not retry, reformulate queries, or switch providers. The other web tool uses an independent service and remains available if authorized (for example, web_fetch for a known URL). Otherwise, answer from the content already obtained and explain which sources are missing.';

/**
 * Permanent failure: no usable web-search provider for the requested capability. Retrying can never
 * succeed, so the note must steer away from a retry loop.
 */
export const WEB_PROVIDER_NOT_CONFIGURED_NOTE =
  'No usable web search provider for this capability (none configured, or the configured one does not support it). Tell the user to configure one in Settings (Web Search); do not retry — it cannot succeed until then.';

export const WEB_PROVIDER_CONFIGURATION_ERROR_NOTE =
  'The configured web search provider has a missing API key or a missing/invalid API host. Tell the user to fix it in Settings (Web Search); do not retry — it cannot succeed until then.';

export const WEB_NETWORK_ERROR_NOTE =
  'Web access failed because of the current network environment. Tell the user to check their network connection and try again; do not retry automatically or provide configuration-specific guidance.';

export const WEB_BROWSER_HANDOFF_NOTE =
  'One or more URLs require user sign-in or verification in Cherry Agent Browser. Ask the user to open the login handoff card to sign in or verify, then retry once they confirm; never attempt to bypass verification.';

const WEB_NETWORK_ERROR_MESSAGE = 'Web access failed. Check your network connection and try again.';
const WEB_PROVIDER_NOT_CONFIGURED_MESSAGE =
  'Web search is unavailable because no compatible provider is configured. Configure one in Settings → Web Search, then try again.';
const WEB_API_KEY_MISSING_MESSAGE =
  'Web search is unavailable because the configured provider is missing an API key. Add one in Settings → Web Search, then try again.';
const WEB_API_HOST_MISSING_MESSAGE =
  'Web search is unavailable because the configured provider is missing an API host. Add one in Settings → Web Search, then try again.';
const WEB_API_HOST_INVALID_MESSAGE =
  "Web search is unavailable because the configured provider's API host is invalid. Enter a valid HTTP(S) URL in Settings → Web Search, then try again.";
const WEB_PROVIDER_UNSUPPORTED_MESSAGE =
  'Web search is unavailable because the configured provider is not supported on this device. Choose a different provider in Settings → Web Search, then try again.';

const WEB_CONFIG_ERROR_PRESENTATION: Record<
  WebSearchConfigErrorCode,
  { userMessage: string; i18nKey: string }
> = {
  provider_not_configured: {
    userMessage: WEB_PROVIDER_NOT_CONFIGURED_MESSAGE,
    i18nKey: 'web_search_provider_unavailable',
  },
  provider_unknown: {
    userMessage: WEB_PROVIDER_NOT_CONFIGURED_MESSAGE,
    i18nKey: 'web_search_provider_unavailable',
  },
  capability_unsupported: {
    userMessage: WEB_PROVIDER_NOT_CONFIGURED_MESSAGE,
    i18nKey: 'web_search_provider_unavailable',
  },
  api_key_missing: {
    userMessage: WEB_API_KEY_MISSING_MESSAGE,
    i18nKey: 'web_search_api_key_missing',
  },
  api_host_missing: {
    userMessage: WEB_API_HOST_MISSING_MESSAGE,
    i18nKey: 'web_search_api_host_missing',
  },
  api_host_invalid: {
    userMessage: WEB_API_HOST_INVALID_MESSAGE,
    i18nKey: 'web_search_api_host_invalid',
  },
  // Mobile-only code; reuses desktop's "pick another provider" key so no new
  // translation string is needed.
  provider_unsupported_on_platform: {
    userMessage: WEB_PROVIDER_UNSUPPORTED_MESSAGE,
    i18nKey: 'web_search_provider_unavailable',
  },
};

function isProxyFakeIpError(message: string): boolean {
  return (
    /Unsafe remote url: DNS resolved to local or private address/i.test(message) &&
    /\b198\.(?:18|19)\.(?:\d{1,3})\.(?:\d{1,3})\b/.test(message)
  );
}

function hasProxyFakeIpFailure(failures: readonly WebSearchFailure[]): boolean {
  return failures.some((failure) => isProxyFakeIpError(failure.message));
}

const PEER_CONNECTION_FAILURE_CODES = new Set([
  'CONNECTION_RESET',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
]);
const PEER_CONNECTION_FAILURE_RE =
  /connection reset|econnreset|socket hang up|connection refused|econnrefused|broken pipe|epipe/i;

function isPeerConnectionFailure(failure: WebSearchFailure): boolean {
  return (
    (failure.code !== undefined && PEER_CONNECTION_FAILURE_CODES.has(failure.code)) ||
    PEER_CONNECTION_FAILURE_RE.test(failure.message)
  );
}

function hasOnlyUnclassifiedNetworkFailures(failures: WebSearchFailure[]): boolean {
  return (
    failures.length > 0 &&
    failures.every((failure) => failure.kind === 'network' && !isPeerConnectionFailure(failure))
  );
}

function isGlobalWebFailure(output: Pick<WebLookupError, 'failures' | 'results'>): boolean {
  if (hasProxyFakeIpFailure(output.failures)) return true;
  return output.results.length === 0 && hasOnlyUnclassifiedNetworkFailures(output.failures);
}

export function createWebLookupError(
  failures: WebSearchFailure[],
  capability: WebSearchCapability,
  results: WebSearchOutput = [],
  providerId?: WebSearchProviderId,
  handoffs?: BrowserHandoffDescriptor[],
): WebLookupError {
  const message = failures
    .map((failure) => `${failure.input}: ${failure.message}`)
    .join('; ')
    .slice(0, 2_000);
  const output: WebLookupError = {
    error: providerId ? `${providerId}: ${message}` : message,
    capability,
    failures,
    results,
    ...(providerId ? { providerId } : {}),
    ...(handoffs && handoffs.length > 0 ? { handoffs } : {}),
  };
  const configFailure = failures.find((failure) => failure.kind === 'configuration');
  if (configFailure?.code && Object.hasOwn(WEB_CONFIG_ERROR_PRESENTATION, configFailure.code)) {
    return {
      ...output,
      ...WEB_CONFIG_ERROR_PRESENTATION[configFailure.code as WebSearchConfigErrorCode],
    };
  }
  if (isGlobalWebFailure(output)) {
    return {
      ...output,
      userMessage: WEB_NETWORK_ERROR_MESSAGE,
      i18nKey: 'web_lookup_network_error',
    };
  }

  return output;
}

/** Explain the failure without changing the shared stop policy. */
function webLookupNote(error: WebLookupError): string {
  if (error.handoffs?.length) {
    return WEB_BROWSER_HANDOFF_NOTE;
  }
  if (error.i18nKey === 'web_lookup_network_error' || hasProxyFakeIpFailure(error.failures)) {
    return WEB_NETWORK_ERROR_NOTE;
  }
  if (error.i18nKey === 'web_search_provider_unavailable') {
    return WEB_PROVIDER_NOT_CONFIGURED_NOTE;
  }
  if (
    error.i18nKey === 'web_search_api_key_missing' ||
    error.i18nKey === 'web_search_api_host_missing' ||
    error.i18nKey === 'web_search_api_host_invalid'
  ) {
    return WEB_PROVIDER_CONFIGURATION_ERROR_NOTE;
  }
  return '';
}

export function isWebLookupError(output: WebLookupResult): output is WebLookupError {
  // Success is always the results array; the error object is the only non-array shape. (A non-strict
  // zod object-parse would misclassify a future object-shaped success that happened to carry `error`.)
  return !Array.isArray(output);
}

/**
 * Shared result projection. Success is the results array the renderer and the
 * model both read; a failure retains partial sources and tells the model to
 * finish using existing content.
 */
export function webLookupToolResult(
  output: WebLookupResult,
  options?: { serviceScoped?: boolean },
): RuntimeToolResult {
  if (isWebLookupError(output)) {
    const globalFailure = isGlobalWebFailure(output);
    const stopNote =
      !globalFailure && options?.serviceScoped
        ? WEB_SERVICE_LOOKUP_ERROR_NOTE
        : WEB_LOOKUP_ERROR_NOTE;
    return {
      value: {
        status: output.results.length > 0 ? 'partial' : 'error',
        message: [output.userMessage ?? output.error, webLookupNote(output), stopNote]
          .filter(Boolean)
          .join(' '),
        error: output.error,
        retryable: false,
        capability: output.capability,
        ...(output.providerId ? { providerId: output.providerId } : {}),
        ...(output.handoffs?.length ? { handoffs: output.handoffs } : {}),
        failures: output.failures,
        results: output.results,
      },
      artifacts: [],
      failure: {
        scope: 'tool',
        ...(globalFailure ? { failureGroup: WEB_FAILURE_GROUP } : {}),
        error: {
          code: 'web_lookup_failed',
          message: output.userMessage ? `${output.userMessage} ${output.error}` : output.error,
          retryable: false,
          origin: 'tool',
        },
      },
    };
  }
  return { value: output, artifacts: [] };
}

function mapResponse(response: WebSearchResponse): WebLookupResult {
  const prefix = newCitePrefix();
  const results = response.results.map((result, index) => ({
    id: citeId(prefix, index),
    title: result.title,
    url: result.url,
    content: result.content,
    ...(result.truncated ? { truncated: true } : {}),
  }));
  return response.failures?.length
    ? createWebLookupError(response.failures, response.capability, results, response.providerId)
    : results;
}

type WebLookupOptions = {
  providerId?: WebSearchProviderId;
  expectedServiceIdentity?: WebSearchServiceIdentity;
  agentBrowser?: WebLookupBrowserPort;
};

export async function searchWeb(
  webSearchService: WebLookupService,
  query: string,
  signal?: AbortSignal,
  options?: WebLookupOptions,
): Promise<WebLookupResult> {
  const { providerId, expectedServiceIdentity } = options ?? {};
  try {
    const response = await webSearchService.searchKeywords(
      { keywords: [query], ...(providerId ? { providerId } : {}) },
      { signal, ...(expectedServiceIdentity ? { expectedServiceIdentity } : {}) },
    );
    return mapResponse(response);
  } catch (error) {
    // A cancellation isn't a provider failure — rethrow so it propagates instead of looking like a
    // retryable error that keeps the tool loop running after the request was already aborted.
    if (signal?.aborted || isAbortError(error) || error instanceof WebSearchServiceDriftError)
      throw error;
    logger.error('webSearchService.searchKeywords failed', error as Error, { query });
    return createWebLookupError([toWebSearchFailure(query, error)], 'searchKeywords');
  }
}

export async function fetchWeb(
  webSearchService: WebLookupService,
  urls: string[],
  signal?: AbortSignal,
  options?: WebLookupOptions,
): Promise<WebLookupResult> {
  const { providerId, expectedServiceIdentity, agentBrowser } = options ?? {};
  if (!agentBrowser) {
    try {
      const response = await webSearchService.fetchUrls(
        { urls, ...(providerId ? { providerId } : {}) },
        { signal, ...(expectedServiceIdentity ? { expectedServiceIdentity } : {}) },
      );
      return mapResponse(response);
    } catch (error) {
      if (signal?.aborted || isAbortError(error) || error instanceof WebSearchServiceDriftError)
        throw error;
      logger.error('webSearchService.fetchUrls failed', error as Error, { urls });
      return createWebLookupError(
        urls.map((url) => toWebSearchFailure(url, error)),
        'fetchUrls',
      );
    }
  }

  let resolvedProviderId: WebSearchProviderId | undefined = providerId;
  const tier1FailuresByUrl = new Map<string, WebSearchFailure>();

  const routed = await routeWebFetch(
    urls,
    {
      fetchTier1Http: async (url, reqSignal): Promise<Tier1FetchOutcome> => {
        try {
          const response = await webSearchService.fetchUrls(
            { urls: [url], ...(providerId ? { providerId } : {}) },
            { signal: reqSignal, ...(expectedServiceIdentity ? { expectedServiceIdentity } : {}) },
          );
          resolvedProviderId = response.providerId ?? resolvedProviderId;
          const firstResult = response.results[0];
          const firstFailure = response.failures?.[0];
          if (firstFailure) {
            tier1FailuresByUrl.set(url, firstFailure);
          }
          if (firstResult && !firstFailure) {
            return {
              ok: true,
              document: {
                url: firstResult.url,
                title: firstResult.title,
                content: firstResult.content,
                ...(firstResult.truncated ? { truncated: true } : {}),
              },
            };
          }
          return {
            ok: false,
            errorMessage: firstFailure?.message ?? 'Empty Tier 1 HTTP fetch result.',
            errorCode: firstFailure ? firstFailure.code : 'extraction_empty',
            httpStatus: firstFailure?.status,
          };
        } catch (error) {
          if (
            reqSignal?.aborted ||
            isAbortError(error) ||
            error instanceof WebSearchServiceDriftError
          ) {
            throw error;
          }
          const failure = toWebSearchFailure(url, error);
          tier1FailuresByUrl.set(url, failure);
          return {
            ok: false,
            errorMessage: failure.message,
            errorCode: failure.code,
            httpStatus: failure.status,
          };
        }
      },
      adapterEngine: {
        isBridgeReady: () => agentBrowser.isBridgeReady(),
        matchUrl: (url) => {
          const site = agentBrowser.matchSocialUrl(url);
          if (!site) return undefined;
          return {
            site,
            supportedCommands: ['read_post'],
          };
        },
        run: (site, _command, input, reqSignal) =>
          agentBrowser.readSocialPost(
            {
              url: input.url,
              site,
              includeComments: input.includeComments,
              maxComments: input.maxComments,
            },
            reqSignal,
          ),
      },
      browserBridge: {
        isReady: () => agentBrowser.isBridgeReady(),
        extractReadablePage: (url, opts, reqSignal) =>
          agentBrowser.extractReadablePage(url, opts, reqSignal),
      },
    },
    signal,
  );

  const prefix = newCitePrefix();
  const results: WebSearchOutput = routed.documents.map((doc, index) => ({
    id: citeId(prefix, index),
    title: doc.title,
    url: doc.url,
    content: doc.content,
    ...(doc.truncated ? { truncated: true } : {}),
  }));

  if (routed.failures.length === 0) {
    return results;
  }

  const failures: WebSearchFailure[] = routed.failures.map((item) => {
    const existing = tier1FailuresByUrl.get(item.url);
    if (item.tier === 'tier1_http' && existing) return existing;
    return {
      input: item.url,
      kind: item.handoff ? 'http' : 'unknown',
      message: item.message,
      ...(item.code ? { code: item.code } : {}),
    };
  });

  return createWebLookupError(failures, 'fetchUrls', results, resolvedProviderId, routed.handoffs);
}
