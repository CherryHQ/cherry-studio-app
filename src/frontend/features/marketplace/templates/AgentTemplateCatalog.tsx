import { ContentState, Catalog, EmptyIllustration } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ScrollViewProps } from 'react-native';

import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import { useAgentTemplateCatalog } from '@/frontend/data/agentTemplates';
import { matchesSearchKeywords, toSearchKeywords } from '@/frontend/utils/search';

import { MarketplaceList } from '../components/MarketplaceList';
import { renderMarketplaceEntry } from '../components/MarketplaceRow';
import { TEMPLATE_COLLECTION_TITLE_KEYS, templateCollections } from './templateCategories';
import { useTemplateEntries } from './useTemplateEntries';

/** Templates preview by category; a search lists every match in one place. */
export function AgentTemplateCatalog({
  alwaysBounceVertical = false,
  browseHeader,
  contentInsetAdjustmentBehavior = 'never',
  query,
  topHeader,
}: {
  alwaysBounceVertical?: boolean;
  browseHeader: ReactNode;
  contentInsetAdjustmentBehavior?: ScrollViewProps['contentInsetAdjustmentBehavior'];
  query: string;
  topHeader?: ReactElement | null;
}) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const dockClearance = useRootNavigationDockClearance();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const { catalog, error, isLoading, refetch } = useAgentTemplateCatalog(language);
  const toEntry = useTemplateEntries(language);
  const templates = catalog?.templates ?? [];
  const keywords = toSearchKeywords(query);

  const state = isLoading ? (
    <ContentState.Loading title={t('marketplace.templates.loading')} />
  ) : error && !catalog ? (
    <ContentState.Error
      title={t('marketplace.templates.loadFailed')}
      primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
    />
  ) : (
    <ContentState.Empty
      icon={<EmptyIllustration scene={keywords.length ? 'search' : 'collection'} size="panel" />}
      title={t('marketplace.templates.empty')}
    />
  );
  // Saved templates stay usable; a failed refresh is a quiet, repeatable note.
  const staleNote =
    error && catalog ? (
      <Catalog.Retry onPress={() => void refetch()} label={t('common.retry')}>
        {t('marketplace.templates.cached')}
      </Catalog.Retry>
    ) : null;

  if (keywords.length)
    return (
      <MarketplaceList
        alwaysBounceVertical={alwaysBounceVertical}
        contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
        empty={state}
        entries={templates
          .filter((template) =>
            matchesSearchKeywords(keywords, [
              template.name,
              template.description,
              template.prompt,
              ...template.group,
            ]),
          )
          .map(toEntry)}
        header={
          topHeader || staleNote ? (
            <>
              {topHeader}
              {staleNote}
            </>
          ) : null
        }
        testID="marketplace-templates"
      />
    );

  return (
    <Catalog.Browse
      alwaysBounceVertical={alwaysBounceVertical}
      bottomClearance={dockClearance}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      header={
        <>
          {topHeader}
          {browseHeader}
          {staleNote}
        </>
      }
      empty={templates.length ? null : state}
      testID="marketplace-templates"
    >
      {templateCollections(templates).map(({ id, templates: members }) => (
        <Catalog.Preview
          renderEntry={renderMarketplaceEntry}
          entries={members.map(toEntry)}
          key={id}
          onOpen={() => router.push({ pathname: '/skills/browse', params: { kind: 'agents', id } })}
          testID={`marketplace-category-${id}`}
          title={t(TEMPLATE_COLLECTION_TITLE_KEYS[id])}
        />
      ))}
    </Catalog.Browse>
  );
}
