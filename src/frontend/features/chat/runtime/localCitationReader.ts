import { WEB_FETCH_TOOL_NAME, WEB_SEARCH_TOOL_NAME } from '@cherrystudio/universal/ai/builtinTools';

import type { useApiClient } from '@/frontend/data';
import { readToolResult, unwrapToolOutput } from '@/frontend/utils/agentToolOutput';
import {
  citableToolName,
  type CitationSource,
  collectScopedSourceUrlCitations,
  isCherryCitationOutput,
  toolCitationSources,
} from '@/frontend/utils/messageCitations';
import { isDeferredToolOutput } from '@/shared/contracts/agent';
import { isDataApiError } from '@/shared/data/api/errors';
import type {
  AgentSessionMessagePage,
  ListAgentSessionMessagesQueryParams,
} from '@/shared/data/api/schemas/agentSessionMessages';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { toSourceUrlParts } from './agentMessageProjection';

const ANCHORED_PAGE_LIMIT = 50;
const OLDER_PAGE_LIMIT = 50;
const MAX_CACHED_PAGES = 200;

type CitationMessagesClient = Pick<ReturnType<typeof useApiClient>, 'get'>;

type CachedCitationPage = {
  entries: readonly { id: string; sources: readonly CitationSource[] }[];
  nextCursor?: string;
};

type InFlightPage = {
  controller: AbortController;
  promise: Promise<CachedCitationPage>;
  waiters: Set<symbol>;
};

function toAbortError(signal: AbortSignal): unknown {
  try {
    signal.throwIfAborted();
  } catch (error) {
    return error;
  }
  return Object.assign(new Error('Aborted'), { name: 'AbortError' });
}

function summarizePage(page: AgentSessionMessagePage): CachedCitationPage {
  return {
    entries: page.items.map((message) => {
      const nativeParts: CherryMessagePart[] = [];
      const syntheticParts: CherryMessagePart[] = [];
      const toolSources: CitationSource[] = [];
      if (message.role === 'assistant' || message.role === 'user') {
        for (const part of message.parts) {
          if (part.type === 'source-url') {
            nativeParts.push({
              type: 'source-url',
              sourceId: part.sourceId,
              title: part.title || undefined,
              url: part.url,
            });
            continue;
          }
          if (
            part.type !== 'dynamic-tool' ||
            (part.state !== 'output-available' && part.state !== 'error')
          )
            continue;
          const { toolRef } = part;
          const builtin = toolRef.source === 'builtin';
          const name = citableToolName(part.toolName, part.input, true);
          const projectsWebSources =
            builtin &&
            (toolRef.capabilityId === WEB_SEARCH_TOOL_NAME ||
              toolRef.capabilityId === WEB_FETCH_TOOL_NAME);
          if ((!name || part.state !== 'output-available') && !projectsWebSources) continue;

          const output = part.output;
          if (isDeferredToolOutput(output)) continue;
          const result = readToolResult(output);
          if (projectsWebSources) syntheticParts.push(...toSourceUrlParts(part, result));
          if (part.state !== 'output-available') continue;
          const value = unwrapToolOutput(output, result);
          const toolName = citableToolName(
            part.toolName,
            part.input,
            builtin || isCherryCitationOutput(value),
          );
          if (toolName) toolSources.push(...toolCitationSources(toolName, value));
        }
      }
      const sources = new Map<string, CitationSource>();
      for (const source of collectScopedSourceUrlCitations([...nativeParts, ...syntheticParts]))
        sources.set(source.id, source);
      for (const source of toolSources) sources.set(source.id, source);
      return {
        id: message.id,
        sources: Array.from(sources.values(), ({ id, title, url }) => ({
          id,
          title,
          ...(url === undefined ? {} : { url }),
        })),
      };
    }),
    nextCursor: page.nextCursor,
  };
}

/**
 * Resolves earlier citation sources for one session with a bounded page cache
 * and in-flight deduplication across concurrent readers.
 */
export function createLocalCitationReader(
  apiClient: CitationMessagesClient,
  sessionId: string,
): (
  messageId: string,
  ids: readonly string[],
  signal: AbortSignal,
  revision?: number,
) => Promise<CitationSource[]> {
  const pageCache = new Map<string, CachedCitationPage>();
  const inFlight = new Map<string, InFlightPage>();
  let cachedRevision: number | undefined;

  const rememberPage = (cacheKey: string, page: CachedCitationPage) => {
    if (pageCache.has(cacheKey)) pageCache.delete(cacheKey);
    else if (pageCache.size >= MAX_CACHED_PAGES) {
      const oldest = pageCache.keys().next().value;
      if (oldest !== undefined) pageCache.delete(oldest);
    }
    pageCache.set(cacheKey, page);
  };

  const getPage = async (query: ListAgentSessionMessagesQueryParams, signal: AbortSignal) => {
    const read = async (params: ListAgentSessionMessagesQueryParams) => {
      signal.throwIfAborted();
      const page = await apiClient.get(`/agent-sessions/${sessionId}/messages`, {
        query: params,
        signal,
      });
      signal.throwIfAborted();
      return page;
    };
    if (!query.aroundMessageId) return read(query);
    try {
      const page = await read(query);
      if (page.items.some(({ id }) => id === query.aroundMessageId)) return page;
    } catch (error) {
      signal.throwIfAborted();
      if (!isDataApiError(error) || error.status !== 404) throw error;
    }
    return read({ limit: ANCHORED_PAGE_LIMIT });
  };

  const fetchPage = async (
    query: ListAgentSessionMessagesQueryParams,
    cacheKey: string,
    requestRevision: number | undefined,
    signal: AbortSignal,
  ): Promise<CachedCitationPage> => {
    signal.throwIfAborted();
    const cached = requestRevision === cachedRevision ? pageCache.get(cacheKey) : undefined;
    if (cached) {
      rememberPage(cacheKey, cached);
      return cached;
    }

    const requestInFlightKey = `${requestRevision}:${cacheKey}`;
    let entry = inFlight.get(requestInFlightKey);
    if (!entry) {
      const controller = new AbortController();
      const created: InFlightPage = {
        controller,
        waiters: new Set(),
        promise: getPage(query, controller.signal)
          .then((page) => {
            const summarized = summarizePage(page);
            if (!controller.signal.aborted && requestRevision === cachedRevision) {
              rememberPage(cacheKey, summarized);
            }
            return summarized;
          })
          .finally(() => {
            if (inFlight.get(requestInFlightKey) === created) inFlight.delete(requestInFlightKey);
          }),
      };
      inFlight.set(requestInFlightKey, created);
      entry = created;
    }

    const waiter = Symbol();
    entry.waiters.add(waiter);
    return new Promise<CachedCitationPage>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        entry.waiters.delete(waiter);
        if (entry.waiters.size === 0) {
          if (inFlight.get(requestInFlightKey) === entry) inFlight.delete(requestInFlightKey);
          entry.controller.abort(signal.reason);
        }
        reject(toAbortError(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();

      entry.promise.then(
        (page) => {
          signal.removeEventListener('abort', onAbort);
          entry.waiters.delete(waiter);
          if (settled) return;
          settled = true;
          if (signal.aborted) {
            reject(toAbortError(signal));
            return;
          }
          resolve(page);
        },
        (error) => {
          signal.removeEventListener('abort', onAbort);
          entry.waiters.delete(waiter);
          if (settled) return;
          settled = true;
          reject(signal.aborted ? toAbortError(signal) : error);
        },
      );
    });
  };

  return async (messageId, ids, signal, revision) => {
    signal.throwIfAborted();
    if (revision !== cachedRevision) {
      cachedRevision = revision;
      pageCache.clear();
    }
    const missing = new Set(ids);
    if (!missing.size) return [];
    const sources: CitationSource[] = [];
    const visited = new Set<string>();
    let page = await fetchPage(
      { aroundMessageId: messageId, aroundMode: 'exact', limit: ANCHORED_PAGE_LIMIT },
      JSON.stringify([messageId]),
      revision,
      signal,
    );
    // A live anchor can be missing from storage. The fallback page starts at the saved head.
    let before = !page.entries.some(({ id }) => id === messageId);

    while (missing.size) {
      signal.throwIfAborted();
      for (const entry of page.entries) {
        if (entry.id === messageId) {
          before = true;
          continue;
        }
        if (!before) continue;
        for (const source of entry.sources) {
          if (missing.delete(source.id)) sources.push(source);
        }
        if (!missing.size) break;
      }
      if (!missing.size || !page.nextCursor || visited.has(page.nextCursor)) break;
      visited.add(page.nextCursor);
      page = await fetchPage(
        { cursor: page.nextCursor, direction: 'older', limit: OLDER_PAGE_LIMIT },
        JSON.stringify([messageId, page.nextCursor]),
        revision,
        signal,
      );
    }

    return sources;
  };
}
