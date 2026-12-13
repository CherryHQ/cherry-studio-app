import MessageCircleIcon from '@cherrystudio/app-icons/icons/message-circle';
import { Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import * as Crypto from 'expo-crypto';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { chatHref } from '@/frontend/appShell/navigation/chat';
import { type AppSearchRequest, useAppSearch } from '@/frontend/appShell/search';
import { EmptyIllustration } from '@/frontend/components/EmptyIllustration';
import { useApiClient } from '@/frontend/data';

import { HighlightedText } from '../components/HighlightedText';
import { searchSessions, type SessionSearchResult } from './sessionSearch';

/** The conversation search shared by the `/search` page and the wide sidebar's search column. */
export function useSessionSearchRequest(): AppSearchRequest<SessionSearchResult> {
  const { t } = useTranslation();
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
  const { t, i18n } = useTranslation();
  const title =
    (result.kind === 'session' ? result.item.name : result.item.sessionTitle) ||
    t('session.list.untitled');
  const subtitle =
    result.kind === 'message'
      ? result.item.snippet
      : new Date(result.item.lastActivityAt).toLocaleString(i18n.language);

  return (
    <View className="flex-row items-center gap-4 py-3">
      <View className="size-11 items-center justify-center rounded-xl border border-border">
        <MessageCircleIcon className="size-6 text-foreground" />
      </View>
      <ContentStack gap="detail" size="fill">
        <HighlightedText
          className="text-base text-foreground"
          mode={result.kind === 'session' ? 'literal' : undefined}
          numberOfLines={1}
          query={query}
          text={title}
        />
        {result.kind === 'message' ? (
          <HighlightedText
            className="text-muted-foreground text-sm"
            numberOfLines={2}
            query={query}
            text={subtitle}
          />
        ) : (
          <Typography.Description numberOfLines={2}>{subtitle}</Typography.Description>
        )}
      </ContentStack>
    </View>
  );
}
