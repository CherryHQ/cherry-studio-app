import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  readToolCitations,
  type ConversationCitationReader,
  type ConversationMessage,
} from '@/frontend/appShell/conversation';
import {
  canReadToolCitations,
  citationIds,
  conversationCitationSources,
  type CitationSource,
} from '@/frontend/utils/messageCitations';
import type { CherryMessagePart } from '@/shared/data/types/message';

const EMPTY_PARTS: readonly CherryMessagePart[] = [];
const rowMemoCache = new WeakMap<
  ConversationMessage,
  { sources: readonly CitationSource[]; row: ConversationMessage }
>();

type CitationRequest = { messageId: string; ids: readonly string[] };

function extendCitationRequests(
  requests: readonly CitationRequest[],
  missing: readonly CitationRequest[],
): readonly CitationRequest[] {
  const unrequested = new Map(missing.map(({ messageId, ids }) => [messageId, new Set(ids)]));
  const retained = requests.filter(({ messageId, ids }) => {
    const remaining = unrequested.get(messageId);
    if (!remaining) return false;
    let stillNeeded = false;
    for (const id of ids) {
      if (remaining.delete(id)) stillNeeded = true;
    }
    return stillNeeded;
  });
  const additions = Array.from(unrequested).flatMap(([messageId, ids]) =>
    ids.size ? [{ messageId, ids: [...ids] }] : [],
  );
  return retained.length === requests.length && !additions.length
    ? requests
    : [...retained, ...additions];
}

function areSourcesEqual(
  left: readonly CitationSource[],
  right: readonly CitationSource[],
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  return left.every(
    (item, index) =>
      item === right[index] ||
      (item.id === right[index].id &&
        item.title === right[index].title &&
        item.url === right[index].url &&
        item.content === right[index].content),
  );
}

/** Source facts load independently of history admission and of opening a tool detail. */
export function useMessageCitationSources(
  messages: readonly ConversationMessage[],
  scope: string,
  readCitations?: ConversationCitationReader,
  revision?: string,
  citationRetryRevision?: number,
) {
  const queryClient = useQueryClient();
  const tasks = useMemo(() => {
    const lastCitation = messages.findLastIndex(
      (message) => citationIds(message.display.data.parts ?? EMPTY_PARTS).length > 0,
    );
    return messages
      .slice(0, lastCitation + 1)
      .flatMap((message) =>
        (message.tools ?? []).flatMap((tool) =>
          tool.state === 'completed' && tool.output && canReadToolCitations(tool.title)
            ? [{ messageId: message.key, tool }]
            : [],
        ),
      );
  }, [messages]);
  const results = useQueries({
    queries: tasks.map(({ messageId, tool }) => ({
      queryKey: [
        'conversation-resource',
        scope,
        revision,
        messageId,
        tool.key,
        tool.input?.kind === 'deferred' ? tool.input.key : null,
        tool.output?.kind === 'deferred' ? tool.output.key : null,
        'citations',
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) => readToolCitations(tool, signal),
      staleTime: Infinity,
      gcTime: 0,
      retry: false,
    })),
    combine: (items) => ({
      sources: items.map((item) => item.data),
      pending: items.some((item) => item.isPending),
    }),
  });
  const loadedRegistry = useMemo(() => {
    const byMessage = new Map<string, CitationSource[]>();
    tasks.forEach(({ messageId }, index) => {
      const sources = results.sources[index];
      if (sources?.length)
        byMessage.set(messageId, [...(byMessage.get(messageId) ?? []), ...sources]);
    });
    return conversationCitationSources(
      messages.map((message) => ({
        id: message.key,
        parts: message.display.data.parts ?? EMPTY_PARTS,
        sources: byMessage.get(message.key) ?? [],
      })),
    );
  }, [messages, tasks, results.sources]);
  const missing = useMemo<readonly CitationRequest[]>(
    () =>
      messages.flatMap((message) => {
        const parts = message.display.data.parts ?? EMPTY_PARTS;
        const citations = citationIds(parts);
        if (citations.length === 0) return [];
        const known = new Set([
          ...(loadedRegistry.get(message.key) ?? []).map((source) => source.id),
          ...parts.flatMap((part) => (part.type === 'source-url' ? [part.sourceId] : [])),
        ]);
        const ids = citations.filter((id) => !known.has(id));
        return ids.length ? [{ messageId: message.key, ids }] : [];
      }),
    [loadedRegistry, messages],
  );
  const [lookup, setLookup] = useState(() => ({ scope, revision, requests: missing }));
  const sameLookup = lookup.scope === scope && lookup.revision === revision;
  // Keep each requested batch observed while its markers remain in the answer. New markers
  // start a separate lookup without replacing the data already resolved for earlier markers.
  const requests = useMemo(
    () => (sameLookup ? extendCitationRequests(lookup.requests, missing) : missing),
    [lookup.requests, missing, sameLookup],
  );
  if (!sameLookup || requests !== lookup.requests) setLookup({ scope, revision, requests });
  const liveAnchors = useMemo(() => {
    const requested = new Set(requests.map(({ messageId }) => messageId));
    return new Set(
      messages
        .filter(
          ({ key, state }) => requested.has(key) && (state === 'pending' || state === 'streaming'),
        )
        .map(({ key }) => key),
    );
  }, [messages, requests]);
  const latestLookup = useRef({ scope, revision, citationRetryRevision, liveAnchors });
  useLayoutEffect(() => {
    const previous = latestLookup.current;
    latestLookup.current = { scope, revision, citationRetryRevision, liveAnchors };
    if (previous.scope !== scope || previous.revision !== revision || !readCitations) return;
    const appended = previous.citationRetryRevision !== citationRetryRevision;
    const persisted = new Set([...previous.liveAnchors].filter((id) => !liveAnchors.has(id)));
    if (!appended && !persisted.size) return;
    void queryClient.invalidateQueries({
      queryKey: ['conversation-resource', scope, revision],
      predicate: ({ queryKey, state }) => {
        const [, , , messageId, kind, ids] = queryKey;
        if (kind !== 'earlier-citations' || typeof messageId !== 'string' || !Array.isArray(ids))
          return false;
        return (
          persisted.has(messageId) ||
          (appended && (!Array.isArray(state.data) || state.data.length < ids.length))
        );
      },
    });
  }, [citationRetryRevision, liveAnchors, queryClient, readCitations, revision, scope]);
  const history = useQueries({
    queries: requests.map(({ messageId, ids }) => ({
      queryKey: ['conversation-resource', scope, revision, messageId, 'earlier-citations', ids],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        while (true) {
          const initial = latestLookup.current;
          const sources = await readCitations!(messageId, ids, signal);
          const next = latestLookup.current;
          const anchorPersisted =
            initial.liveAnchors.has(messageId) && !next.liveAnchors.has(messageId);
          const unresolvedAfterAppend =
            sources.length < ids.length &&
            initial.citationRetryRevision !== next.citationRetryRevision;
          if (
            initial.scope !== next.scope ||
            initial.revision !== next.revision ||
            (!anchorPersisted && !unresolvedAfterAppend)
          )
            return sources;
          // A first lookup already in flight can finish after the invalidation that raced it.
          signal.throwIfAborted();
        }
      },
      enabled: Boolean(readCitations) && !results.pending,
      staleTime: Infinity,
      gcTime: 0,
      retry: false,
    })),
    combine: (items) => items.map((item) => item.data),
  });
  const registry = useMemo(() => {
    const next = new Map(loadedRegistry);
    const unresolved = new Map(missing.map(({ messageId, ids }) => [messageId, new Set(ids)]));
    requests.forEach(({ messageId }, index) => {
      const ids = unresolved.get(messageId);
      const sources = history[index]?.filter(({ id }) => ids?.delete(id));
      if (sources?.length) next.set(messageId, [...(next.get(messageId) ?? []), ...sources]);
    });
    return next;
  }, [history, loadedRegistry, missing, requests]);
  return useMemo(() => {
    const next = messages.map((message) => {
      const sources = registry.get(message.key);
      if (!sources?.length) return message;
      const cached = rowMemoCache.get(message);
      if (cached && areSourcesEqual(cached.sources, sources)) return cached.row;
      const row: ConversationMessage = {
        ...message,
        display: {
          ...message.display,
          data: { ...message.display.data, citationSources: sources },
        },
      };
      rowMemoCache.set(message, { sources, row });
      return row;
    });
    return next.every((message, index) => message === messages[index]) ? messages : next;
  }, [messages, registry]);
}
