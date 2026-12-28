import { Catalog, ContentState, EmptyIllustration } from '@cherrystudio/ui/components';
import { PageContainer } from '@cherrystudio/ui/layout';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';

import { RouteHeader } from '@/frontend/appShell/header';
import { InlineSearch, useInlineSearch } from '@/frontend/components/InlineSearch';
import { useAgentTemplateCatalog } from '@/frontend/data/agentTemplates';
import { useI18n } from '@/frontend/i18n';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

import { MarketplaceList } from '../components/MarketplaceList';
import { SkillCatalogState } from '../skills/SkillCatalogState';
import { formatSkillCategoryLabel } from '../skills/skillCategories';
import { useSkillCatalogView } from '../skills/useSkillCatalogView';
import { SKILL_SOURCE_TITLES, type SkillDiscoverySource } from '../skills/useSkillDiscovery';
import {
  TEMPLATE_COLLECTION_TITLE_KEYS,
  type TemplateCollectionId,
  templateCollections,
} from '../templates/templateCategories';
import { useTemplateEntries } from '../templates/useTemplateEntries';

/** Everything in one section of the Marketplace: a Skill source/category or an Agent category. */
export function MarketplaceBrowseScreen() {
  const params = useLocalSearchParams<{
    category?: string | string[];
    id?: string | string[];
    kind?: string | string[];
    query?: string | string[];
  }>();
  const id = getSingleRouteParam(params.id) ?? '';
  const kind = getSingleRouteParam(params.kind);
  const category = getSingleRouteParam(params.category) ?? '';
  const initialQuery = getSingleRouteParam(params.query) ?? '';
  if (kind === 'skills' || (!kind && !Object.hasOwn(TEMPLATE_COLLECTION_TITLE_KEYS, id))) {
    const source: SkillDiscoverySource = id === 'skills-sh' ? 'skills-sh' : 'cherryin';
    return (
      <SkillSourceList
        category={source === 'cherryin' ? category : ''}
        initialQuery={initialQuery}
        key={`${source}:${category}:${initialQuery}`}
        source={source}
      />
    );
  }
  const templateCategory: TemplateCollectionId = Object.hasOwn(TEMPLATE_COLLECTION_TITLE_KEYS, id)
    ? (id as TemplateCollectionId)
    : 'other';
  return <TemplateCategoryList category={templateCategory} key={templateCategory} />;
}

function SkillSourceList({
  category,
  initialQuery,
  source,
}: {
  category: string;
  initialQuery: string;
  source: SkillDiscoverySource;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState(initialQuery);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const view = useSkillCatalogView({ category, query, source });
  const allowSearchDrag = isSearchFocused || view.hasQuery;
  const title = category ? formatSkillCategoryLabel(category, t) : SKILL_SOURCE_TITLES[source];
  const staleNote = view.isStale ? (
    <Catalog.Retry label={t('common.retry')} onPress={view.onRetry}>
      {t('marketplace.skills.cached')}
    </Catalog.Retry>
  ) : null;

  return (
    <>
      <RouteHeader title={title} />
      <InlineSearch
        onBlur={() => setIsSearchFocused(false)}
        onChangeText={setQuery}
        onFocus={() => setIsSearchFocused(true)}
        value={query}
      />
      <PageContainer flex gutter="none" surface="background">
        <MarketplaceList
          alwaysBounceVertical={allowSearchDrag}
          empty={
            <SkillCatalogState
              error={view.error}
              hasQuery={view.isLink || view.hasQuery || Boolean(view.activeCategory)}
              isLoading={view.isLoading}
              onRetry={view.onRetry}
            />
          }
          entries={view.entries}
          header={staleNote}
          onRefresh={view.onRefresh}
          refreshing={view.isRefreshing}
          testID="marketplace-browse"
        />
      </PageContainer>
    </>
  );
}

function TemplateCategoryList({ category }: { category: TemplateCollectionId }) {
  const { t, locale } = useI18n();
  const language = locale;
  const { catalog, error, isLoading, refetch } = useAgentTemplateCatalog(language);
  const toEntry = useTemplateEntries(language);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const templates = useMemo(
    () =>
      templateCollections(catalog?.templates ?? []).find((collection) => collection.id === category)
        ?.templates ?? [],
    [catalog?.templates, category],
  );
  const {
    isFiltering,
    query,
    results: filteredTemplates,
    setQuery,
  } = useInlineSearch({
    fields: (template) => [template.name, template.description, template.prompt, ...template.group],
    items: templates,
  });
  const allowSearchDrag = isSearchFocused || query.trim().length > 0;
  return (
    <>
      <RouteHeader title={t(TEMPLATE_COLLECTION_TITLE_KEYS[category])} />
      <InlineSearch
        onBlur={() => setIsSearchFocused(false)}
        onChangeText={setQuery}
        onFocus={() => setIsSearchFocused(true)}
        value={query}
      />
      <PageContainer flex gutter="none" surface="background">
        <MarketplaceList
          alwaysBounceVertical={allowSearchDrag}
          empty={
            isLoading ? (
              <ContentState.Loading title={t('marketplace.templates.loading')} />
            ) : error && !catalog ? (
              <ContentState.Error
                title={t('marketplace.templates.loadFailed')}
                primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
              />
            ) : (
              <ContentState.Empty
                icon={
                  <EmptyIllustration scene={isFiltering ? 'search' : 'collection'} size="section" />
                }
                title={t('marketplace.templates.empty')}
              />
            )
          }
          entries={filteredTemplates.map(toEntry)}
          testID="marketplace-browse"
        />
      </PageContainer>
    </>
  );
}
