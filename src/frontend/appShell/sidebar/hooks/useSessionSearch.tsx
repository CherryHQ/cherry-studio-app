import { Drawer, EmptyIllustration } from '@cherrystudio/ui/components';
import { useCallback, useMemo } from 'react';

import { chatHref, createChatSearchHandoff } from '@/frontend/appShell/navigation/chat';
import { type AppSearchRequest, useAppSearch } from '@/frontend/appShell/search';
import { useApiClient } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import { getSearchHighlightSegments } from '@/frontend/utils/searchHighlight';

import { searchSessions, type SessionSearchResult } from './sessionSearch';

/** The conversation search shared by the `/search` page and the wide sidebar's search column. */
export function useSessionSearchRequest(): AppSearchRequest<SessionSearchResult> {
  const { t } = useI18n();
  const apiClient = useApiClient();

  return useMemo(
    () => ({
      debounceMs: 250,
      emptyIcon: <EmptyIllustration scene="search" size="section" />,
      emptyText: t('session.search.noResults'),
      getAccessibilityLabel: ({ item, kind }) =>
        kind === 'session'
          ? item.name || t('session.list.untitled')
          : `${item.sessionTitle || t('session.list.untitled')}: ${item.snippet}`,
      keyExtractor: ({ item, kind }) =>
        kind === 'session' ? `session:${item.id}` : `message:${item.messageId}`,
      loadRecent: async ({ signal }) => {
        if (signal.aborted) return { groups: [] };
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
      search: (input) =>
        searchSessions(apiClient, input, {
          sessions: t('session.search.sessions'),
          messages: t('session.search.messages'),
        }),
    }),
    [apiClient, t],
  );
}

/** The chat a selected result opens; a message result also locates its message again. */
export function sessionSearchResultHref(result: SessionSearchResult) {
  return chatHref(
    result.kind === 'session'
      ? { kind: 'session', sessionId: result.item.id }
      : {
          kind: 'session',
          sessionId: result.item.sessionId,
          messageId: result.item.messageId,
          messageRequestId: createChatSearchHandoff(result.item, result.query),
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
    (result.kind === 'session' ? result.item.name : result.item.sessionTitle) ||
    t('session.list.untitled');
  const subtitle =
    result.kind === 'message'
      ? result.item.snippet
      : format.dateTime(new Date(result.item.lastActivityAt));

  const titleMatch = useMemo(
    () =>
      query
        ? getSearchHighlightSegments(title, query, result.kind === 'session' ? 'literal' : 'terms')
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
