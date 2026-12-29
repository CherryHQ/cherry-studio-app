import { Drawer, EmptyIllustration } from '@cherrystudio/ui/components';
import * as Crypto from 'expo-crypto';
import { useCallback, useMemo, useSyncExternalStore } from 'react';

import {
  type CatalogCursor,
  ConversationReadError,
  useOptionalConversationSources,
} from '@/frontend/appShell/conversation';
import { chatHref, conversationHref } from '@/frontend/appShell/navigation/chat';
import { type AppSearchRequest, useAppSearch } from '@/frontend/appShell/search';
import { useApiClient } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import { getSearchHighlightSegments } from '@/frontend/utils/searchHighlight';

import { searchSessions, type SessionSearchResult } from './sessionSearch';

/**
 * Reactively reports whether the active remote desktop source advertises `catalog.searchSupported`,
 * keeping the sidebar search button hidden on older v0.14.1 hosts without leaking remote internals.
 */
export function useRemoteSearchSupported(remoteConnectionId?: string): boolean {
  const sources = useOptionalConversationSources();
  const getSnapshot = useCallback(() => {
    if (!remoteConnectionId || !sources) return false;
    return (
      sources
        .peek({ kind: 'desktop', connectionId: remoteConnectionId })
        ?.catalog.searchSupported?.getSnapshot() ?? false
    );
  }, [remoteConnectionId, sources]);
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!remoteConnectionId || !sources) return () => {};
      let unsubscribeCapability: (() => void) | undefined;
      const bindCapability = () => {
        unsubscribeCapability?.();
        unsubscribeCapability = sources
          .peek({ kind: 'desktop', connectionId: remoteConnectionId })
          ?.catalog.searchSupported?.subscribe(onStoreChange);
      };
      bindCapability();
      const unsubscribeSources = sources.subscribe?.(() => {
        bindCapability();
        onStoreChange();
      });
      return () => {
        unsubscribeSources?.();
        unsubscribeCapability?.();
      };
    },
    [remoteConnectionId, sources],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** The conversation search shared by the `/search` page and the wide sidebar's search column. */
export function useSessionSearchRequest(
  remoteConnectionId?: string,
): AppSearchRequest<SessionSearchResult> {
  const { t } = useI18n();
  const apiClient = useApiClient();
  const sources = useOptionalConversationSources();

  return useMemo(() => {
    const remoteCursors = new Map<string, CatalogCursor>();
    let nextCursorId = 0;

    return {
      debounceMs: 250,
      emptyIcon: <EmptyIllustration scene="search" size="section" />,
      emptyText: t('session.search.noResults'),
      getAccessibilityLabel: (result) =>
        result.kind === 'session'
          ? result.item.name || t('session.list.untitled')
          : result.kind === 'remote-session'
            ? result.item.title || t('session.list.untitled')
            : `${result.item.sessionTitle || t('session.list.untitled')}: ${result.item.snippet}`,
      keyExtractor: (result) =>
        result.kind === 'session'
          ? `session:${result.item.id}`
          : result.kind === 'remote-session'
            ? `remote-session:${result.item.ref.sessionId}`
            : `message:${result.item.messageId}`,
      loadRecent: async ({ signal }) => {
        if (signal.aborted) return { groups: [] };
        if (remoteConnectionId) {
          const remoteSource = sources?.peek({ kind: 'desktop', connectionId: remoteConnectionId });
          if (!remoteSource) return { groups: [] };
          try {
            const page = await remoteSource.catalog.listSessions({}, undefined, signal);
            if (signal.aborted) return { groups: [] };
            return {
              groups: page.items.length
                ? [
                    {
                      key: 'recent',
                      title: t('session.search.recent'),
                      items: page.items.slice(0, 10).map((item) => ({
                        kind: 'remote-session' as const,
                        item,
                      })),
                    },
                  ]
                : [],
            };
          } catch (error) {
            if (error instanceof ConversationReadError) return { groups: [] };
            throw error;
          }
        }
        const page = await apiClient.get('/agent-sessions', { query: { limit: 10 }, signal });
        return {
          groups: page.items.length
            ? [
                {
                  key: 'recent',
                  title: t('session.search.recent'),
                  items: page.items.map((item) => ({ kind: 'session' as const, item })),
                },
              ]
            : [],
        };
      },
      placeholder: t('session.search.placeholder'),
      renderItem: (result, context) => (
        <SessionSearchResultRow query={context?.query} result={result} />
      ),
      search: async (input) => {
        if (input.signal.aborted) return { groups: [] };
        if (remoteConnectionId) {
          const remoteSource = sources?.peek({ kind: 'desktop', connectionId: remoteConnectionId });
          if (!remoteSource) return { groups: [] };
          try {
            const cursor = input.cursor ? remoteCursors.get(input.cursor) : undefined;
            const page = await remoteSource.catalog.listSessions(
              { search: input.query },
              cursor,
              input.signal,
            );
            if (input.signal.aborted) return { groups: [] };
            let nextCursor: string | undefined;
            if (page.next) {
              nextCursor = `remote:${++nextCursorId}`;
              remoteCursors.set(nextCursor, page.next);
            }
            return {
              groups: [
                {
                  key: 'sessions',
                  title: t('session.search.sessions'),
                  items: page.items.map((item) => ({ kind: 'remote-session' as const, item })),
                  nextCursor,
                },
              ],
            };
          } catch (error) {
            if (
              error instanceof ConversationReadError &&
              (error.failure.code === 'upgrade-required' ||
                error.failure.code === 'unsupported' ||
                error.failure.code === 'invalid-input')
            ) {
              return { groups: [] };
            }
            throw error;
          }
        }
        return searchSessions(apiClient, input, {
          sessions: t('session.search.sessions'),
          messages: t('session.search.messages'),
        });
      },
    };
  }, [apiClient, remoteConnectionId, sources, t]);
}

/** The chat a selected result opens; a message result also locates its message again. */
export function sessionSearchResultHref(result: SessionSearchResult) {
  if (result.kind === 'remote-session') {
    return conversationHref(result.item.ref);
  }
  return chatHref(
    result.kind === 'session'
      ? { kind: 'session', sessionId: result.item.id }
      : {
          kind: 'session',
          sessionId: result.item.sessionId,
          messageId: result.item.messageId,
          messageRequestId: Crypto.randomUUID(),
        },
  );
}

export function useSessionSearch(
  request: AppSearchRequest<SessionSearchResult>,
  onSelect: (result: SessionSearchResult) => void,
  onSelectionStart: () => void,
) {
  const { open } = useAppSearch();
  return useCallback(() => {
    void open(request, onSelectionStart).then((outcome) => {
      if (outcome.type === 'selected') onSelect(outcome.item);
    });
  }, [onSelect, onSelectionStart, open, request]);
}

function SessionSearchResultRow({
  query,
  result,
}: {
  query?: string;
  result: SessionSearchResult;
}) {
  const { t, format } = useI18n();
  const title =
    (result.kind === 'session'
      ? result.item.name
      : result.kind === 'remote-session'
        ? result.item.title
        : result.item.sessionTitle) || t('session.list.untitled');
  const remoteTimestamp =
    result.kind === 'remote-session'
      ? (result.item.lastActivityAt ?? result.item.updatedAt)
      : undefined;
  const subtitle =
    result.kind === 'message'
      ? result.item.snippet
      : result.kind === 'remote-session'
        ? remoteTimestamp
          ? format.dateTime(new Date(remoteTimestamp))
          : ''
        : format.dateTime(new Date(result.item.lastActivityAt));

  const titleMatch = useMemo(
    () =>
      query
        ? getSearchHighlightSegments(title, query, result.kind === 'message' ? 'terms' : 'literal')
        : title,
    [query, result.kind, title],
  );
  const description = useMemo(
    () =>
      result.kind === 'message' && query ? getSearchHighlightSegments(subtitle, query) : subtitle,
    [query, result.kind, subtitle],
  );
  return <Drawer.Result title={titleMatch} description={description} />;
}
