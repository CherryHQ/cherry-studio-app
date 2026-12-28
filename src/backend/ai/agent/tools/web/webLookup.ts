/**
 * Web search / fetch core — mirrors desktop `src/main/ai/tools/webLookup.ts`.
 *
 * Desktop shares this between its builtin tools and its Claude Code MCP bridge,
 * so the tool file there is a thin wrapper; mobile keeps the same split to make
 * the two readable side by side.
 *
 * Failed lookups retain diagnostics and any successful sources, then stop web
 * access for the affected service this turn—except target-page `web_fetch`
 * failures, which stay call-scoped while caching the failed URL. Cancellation
 * still propagates to the caller.
 */

import {
  type WebSearchService,
  WebSearchServiceDriftError,
  type WebSearchServiceIdentity,
} from '@/backend/services/webSearch';
import { isAbortError, toWebSearchFailure } from '@/backend/services/webSearch/utils/errors';
import type { WebSearchConfigErrorCode } from '@/backend/services/webSearch/WebSearchConfigError';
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

export const WEB_SEARCH_DESCRIPTION = `Search current or uncertain facts. Skip math, code reasoning and stable facts. Batch focused queries in authoritative sources' language.`;

export const WEB_FETCH_DESCRIPTION = `Read known pages beyond snippets. If truncated, only smaller batches may reveal more cached text. For supported images/documents use download_file; save_to_library only on request.`;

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
};
export type WebLookupResult = WebSearchOutput | WebLookupError;

/** Global and unknown-service failures stop both web tools. */
export const WEB_LOOKUP_ERROR_NOTE =
  'Stop web lookups for this turn. Do not retry, reformulate queries, switch providers, or call either web tool again. Answer using the content already obtained and explain which sources could not be read; if no content was obtained, explain the failure.';

const WEB_SERVICE_LOOKUP_ERROR_NOTE =
  'Stop using the failed web service for this turn. Do not retry, reformulate queries, or switch providers. The other web tool uses an independent service and remains available if authorized (for example, web_fetch for a known URL). Otherwise, answer from the content already obtained and explain which sources are missing.';

const WEB_TARGET_PAGE_ERROR_NOTE =
  'The failed URL(s) could not be read. Do not retry them; you may still call web_fetch for other URLs or answer from content already obtained and explain which sources could not be read.';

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

const TARGET_PAGE_HTTP_STATUSES = new Set([404, 410, 422, 451]);
const TARGET_PAGE_INVALID_RESPONSE_CODES = new Set([
  'empty_content',
  'extraction_empty',
  'page_empty',
  'page_content_type',
  'page_charset',
  'page_invalid_url',
  'page_unsupported_url',
  'page_redirect_limit',
  'page_redirect_missing',
  'page_redirect_invalid',
  'page_invalid_body',
  'RESPONSE_TOO_LARGE',
]);

function isTargetPageFetchFailure(
  failure: WebSearchFailure,
  allowTargetPageHttpStatuses: boolean,
): boolean {
  if (failure.kind === 'http') {
    return (
      (allowTargetPageHttpStatuses || failure.code === 'page_http_error') &&
      failure.status !== undefined &&
      TARGET_PAGE_HTTP_STATUSES.has(failure.status)
    );
  }
  if (failure.kind === 'provider') {
    return failure.code === 'page_fetch_failed';
  }
  return (
    failure.kind === 'invalid_response' &&
    failure.code !== undefined &&
    TARGET_PAGE_INVALID_RESPONSE_CODES.has(failure.code)
  );
}

function isTargetPageOnlyFailure(
  output: Pick<WebLookupError, 'capability' | 'failures'>,
  allowTargetPageHttpStatuses: boolean,
): boolean {
  return (
    output.capability === 'fetchUrls' &&
    output.failures.length > 0 &&
    output.failures.every((failure) =>
      isTargetPageFetchFailure(failure, allowTargetPageHttpStatuses),
    )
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
  options?: { serviceScoped?: boolean; allowTargetPageHttpStatuses?: boolean },
): RuntimeToolResult {
  if (isWebLookupError(output)) {
    const globalFailure = isGlobalWebFailure(output);
    const targetPageOnly =
      !globalFailure &&
      isTargetPageOnlyFailure(output, Boolean(options?.allowTargetPageHttpStatuses));
    const stopNote = targetPageOnly
      ? WEB_TARGET_PAGE_ERROR_NOTE
      : !globalFailure && options?.serviceScoped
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
        failures: output.failures,
        results: output.results,
      },
      artifacts: [],
      failure: {
        scope: targetPageOnly ? 'call' : 'tool',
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
  const { providerId, expectedServiceIdentity } = options ?? {};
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
