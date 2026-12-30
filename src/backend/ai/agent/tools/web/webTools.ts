/**
 * Web search and fetch.
 *
 * The system catalog creates fresh tools for each turn. Keep request reuse
 * here so it cannot outlive that turn. Provider resolution,
 * mapping, and error classification live in `webLookup`.
 */

import * as z from 'zod';

import type { WebSearchService, WebSearchServiceIdentity } from '@/backend/services/webSearch';
import { boundWebFetchResults } from '@/backend/services/webSearch/postProcessing';
import { WEB_FETCH_TOOL_NAME, WEB_SEARCH_TOOL_NAME } from '@/shared/data/builtInTools/names';
import type { WebSearchCapability } from '@/shared/data/types/webSearch';

import type { RuntimeTool, RuntimeToolResult } from '../../runtime';
import {
  formatDirectWebFailureGroup,
  isOverlappingFailureGroup,
  raceAbort,
  WEB_FAILURE_GROUP,
  WEB_LOCAL_FAILURE_GROUP,
} from '../../runtime';
import { toRuntimeInputSchema } from '../runtimeToolSchema';
import {
  createWebLookupError,
  fetchWeb,
  isWebLookupError,
  searchWeb,
  WEB_FETCH_DESCRIPTION,
  WEB_SEARCH_DESCRIPTION,
  type WebLookupResult,
  webLookupToolResult,
} from './webLookup';
import { parseWebSearchInput, webFetchInputSchema, webSearchToolInputSchema } from './webToolInput';

export type WebSearchToolDependencies = {
  webSearch: Pick<WebSearchService, 'fetchUrls' | 'searchKeywords'>;
  serviceIdentities?: Partial<Record<WebSearchCapability, WebSearchServiceIdentity | null>>;
};

function resolveWebToolFailureGroup(identity: WebSearchServiceIdentity | null | undefined): string {
  if (!identity) return WEB_FAILURE_GROUP;
  if (identity.kind === 'local') return WEB_LOCAL_FAILURE_GROUP;
  if (!identity.isOfficialDirect) return WEB_FAILURE_GROUP;
  return formatDirectWebFailureGroup(
    identity.providerId === 'exa-mcp'
      ? 'exa'
      : (identity.credentialsProviderId ?? identity.providerId),
  );
}

function supportsTargetPageHttpStatuses(
  identity: WebSearchServiceIdentity | null | undefined,
): boolean {
  if (!identity) return false;
  if (identity.kind === 'local') return true;
  return identity.providerId === 'jina' && identity.isOfficialDirect;
}

export function createWebTools(deps: WebSearchToolDependencies): RuntimeTool[] {
  const runSearch = createLookupRunner();
  const runFetch = createLookupRunner();
  const searchIdentity = deps.serviceIdentities?.searchKeywords;
  const fetchIdentity = deps.serviceIdentities?.fetchUrls;
  const searchGroup = resolveWebToolFailureGroup(searchIdentity);
  const fetchGroup = resolveWebToolFailureGroup(fetchIdentity);
  const searchServiceScoped =
    searchGroup !== WEB_FAILURE_GROUP &&
    (fetchIdentity === undefined || !isOverlappingFailureGroup(searchGroup, fetchGroup));
  const fetchServiceScoped =
    fetchGroup !== WEB_FAILURE_GROUP &&
    (searchIdentity === undefined || !isOverlappingFailureGroup(searchGroup, fetchGroup));
  const allowTargetPageHttpStatuses = supportsTargetPageHttpStatuses(fetchIdentity);
  const searchOptions = {
    providerId: searchIdentity?.providerId,
    expectedServiceIdentity:
      searchGroup !== WEB_FAILURE_GROUP ? (searchIdentity ?? undefined) : undefined,
  };
  const fetchOptions = {
    providerId: fetchIdentity?.providerId,
    expectedServiceIdentity:
      fetchGroup !== WEB_FAILURE_GROUP ? (fetchIdentity ?? undefined) : undefined,
  };
  return [
    {
      ref: { source: 'builtin', capabilityId: WEB_SEARCH_TOOL_NAME },
      providerName: WEB_SEARCH_TOOL_NAME,
      displayName: 'Web search',
      description: WEB_SEARCH_DESCRIPTION,
      inputSchema: toRuntimeInputSchema(webSearchToolInputSchema),
      approval: 'auto',
      failureGroup: searchGroup,
      execute: async ({ input, signal }) => {
        const parsed = parseWebSearchInput(input);
        if (!parsed.success) {
          return invalidInput(parsed.error);
        }
        const queries = parsed.data.queries ?? [parsed.data.query!];
        const unique = [...new Set(queries.map((query) => query.replace(/\s+/gu, ' ')))];
        const outputs = await Promise.all(
          unique.map((query) =>
            runSearch(query, () => searchWeb(deps.webSearch, query, signal, searchOptions), signal),
          ),
        );
        return lookupResults(outputs, 'searchKeywords', searchServiceScoped);
      },
    },
    {
      ref: { source: 'builtin', capabilityId: WEB_FETCH_TOOL_NAME },
      providerName: WEB_FETCH_TOOL_NAME,
      displayName: 'Fetch web page',
      description: WEB_FETCH_DESCRIPTION,
      inputSchema: toRuntimeInputSchema(webFetchInputSchema),
      approval: 'auto',
      failureGroup: fetchGroup,
      execute: async ({ input, signal }) => {
        const parsed = webFetchInputSchema.safeParse(input);
        if (!parsed.success) {
          return invalidInput(parsed.error);
        }
        const urls = [...new Set(parsed.data.urls)].sort();
        // Cache each URL so overlapping batches reuse sources and citation ids.
        const outputs = await Promise.all(
          urls.map((url) =>
            runFetch(url, () => fetchWeb(deps.webSearch, [url], signal, fetchOptions), signal),
          ),
        );
        return lookupResults(outputs, 'fetchUrls', fetchServiceScoped, allowTargetPageHttpStatuses);
      },
    },
  ];
}

function lookupResults(
  outputs: WebLookupResult[],
  capability: WebSearchCapability,
  serviceScoped: boolean,
  allowTargetPageHttpStatuses = false,
) {
  const failures = outputs.filter(isWebLookupError);
  const items = outputs.flatMap((output) => (isWebLookupError(output) ? output.results : output));
  const results = capability === 'fetchUrls' ? boundWebFetchResults(items) : items;
  return webLookupToolResult(
    failures.length
      ? createWebLookupError(
          failures.flatMap((output) => output.failures),
          capability,
          results,
          failures[0].providerId,
        )
      : results,
    { serviceScoped, allowTargetPageHttpStatuses },
  );
}

/** Share pending/completed lookups, including failures that must not be retried this turn. */
function createLookupRunner() {
  const lookups = new Map<string, Promise<WebLookupResult>>();

  return async (
    key: string,
    lookup: () => Promise<WebLookupResult>,
    signal: AbortSignal,
  ): Promise<WebLookupResult> => {
    signal.throwIfAborted();
    const cached = lookups.get(key);
    if (cached) return raceAbort(cached, signal);

    const result = lookup().catch((error: unknown) => {
      lookups.delete(key);
      throw error;
    });
    lookups.set(key, result);
    return raceAbort(result, signal);
  };
}

/** A malformed call is the model's to fix, so it settles as a value it can read. */
function invalidInput(error: z.ZodError): RuntimeToolResult {
  const message = `Invalid input: ${z.prettifyError(error)}`;
  return {
    failure: {
      scope: 'call',
      error: { code: 'invalid_tool_input', message, retryable: true, origin: 'tool' },
    },
    value: {
      status: 'error',
      message,
      retryable: true,
    },
    artifacts: [],
  };
}
