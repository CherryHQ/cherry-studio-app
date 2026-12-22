import {
  Button,
  Catalog,
  ContentState,
  EmptyIllustration,
  Spinner,
} from '@cherrystudio/ui/components';
import { PageContainer } from '@cherrystudio/ui/layout';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { InlineSearch, useInlineSearch } from '@/frontend/components/InlineSearch';
import { useAgentTemplateCatalog } from '@/frontend/data/agentTemplates';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

import { MarketplaceList } from './components/MarketplaceList';
import { SKILL_SOURCE_TITLES, SkillDiscoveryState } from './skills/MarketplaceSkills';
import {
  type SkillDiscoverySource,
  useSettledQuery,
  useSkillDiscovery,
} from './skills/useSkillDiscovery';
import {
  TEMPLATE_COLLECTION_TITLE_KEYS,
  type TemplateCollectionId,
  templateCollections,
} from './templates/templateCategories';
import { useTemplateEntries } from './templates/useTemplateEntries';

/** Everything in one section of the Marketplace: a Skill source's results or an Agent category. */
export function MarketplaceBrowseScreen() {
  const params = useLocalSearchParams<{
    id?: string | string[];
    kind?: string | string[];
    query?: string | string[];
  }>();
  const id = getSingleRouteParam(params.id) ?? '';
  const kind = getSingleRouteParam(params.kind);
  const initialQuery = getSingleRouteParam(params.query) ?? '';
  if (kind === 'skills' || (!kind && !Object.hasOwn(TEMPLATE_COLLECTION_TITLE_KEYS, id))) {
    const source: SkillDiscoverySource = id === 'skills-sh' ? 'skills-sh' : 'cherryin';
    return (
      <SkillSourceList
        initialQuery={initialQuery}
        key={`${source}:${initialQuery}`}
        source={source}
      />
    );
  }
  const category: TemplateCollectionId = Object.hasOwn(TEMPLATE_COLLECTION_TITLE_KEYS, id)
    ? (id as TemplateCollectionId)
    : 'other';
  return <TemplateCategoryList category={category} key={category} />;
}

function SkillSourceList({
  initialQuery,
  source,
}: {
  initialQuery: string;
  source: SkillDiscoverySource;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState(initialQuery);
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const search = useSettledQuery(query);
  const isSettling = query.trim() !== search;
  const discovery = useSkillDiscovery(source, search);
  const { query: pages } = discovery;
  const allowSearchDrag = isSearchFocused || query.trim().length > 0;
  return (
    <>
      <RouteHeader title={SKILL_SOURCE_TITLES[source]} />
      <InlineSearch
        onBlur={() => setIsSearchFocused(false)}
        onChangeText={setQuery}
        onFocus={() => setIsSearchFocused(true)}
        value={query}
      />
      <PageContainer flex gutter="none" surface="background">
        <MarketplaceList
          alwaysBounceVertical={allowSearchDrag}
          empty={<SkillDiscoveryState discovery={discovery} isSettling={isSettling} />}
          entries={isSettling ? [] : discovery.entries}
          footer={
            isSettling ? null : pages.isFetchingNextPage ? (
              <Catalog.Pagination loading>
                <Spinner accessibilityLabel={t('skills.loading')} size="sm" />
              </Catalog.Pagination>
            ) : pages.isFetchNextPageError ? (
              <Catalog.Pagination>
                <Button onPress={() => void pages.fetchNextPage()} size="sm" variant="ghost">
                  {t('common.retry')}
                </Button>
              </Catalog.Pagination>
            ) : null
          }
          onEndReached={() => {
            if (
              !isSettling &&
              pages.hasNextPage &&
              !pages.isFetching &&
              !pages.isFetchNextPageError
            )
              void pages.fetchNextPage();
          }}
          testID="marketplace-browse"
        />
      </PageContainer>
    </>
  );
}

function TemplateCategoryList({ category }: { category: TemplateCollectionId }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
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
