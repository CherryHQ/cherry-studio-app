import { Catalog, ContentState, EmptyIllustration } from '@cherrystudio/ui/components';
import { PageContainer } from '@cherrystudio/ui/layout';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';

import { RouteHeader } from '@/frontend/appShell/header';
import { InlineSearch, useInlineSearch } from '@/frontend/components/InlineSearch';
import { useAgentTemplateCatalog } from '@/frontend/data/agentTemplates';
import { useI18n } from '@/frontend/i18n';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import { toSearchKeywords } from '@/frontend/utils/search';

import { MarketplaceList } from '../components/MarketplaceList';
import { SKILL_SOURCE_TITLES, SkillCatalogState } from '../skills/MarketplaceSkills';
import { formatSkillCategoryLabel, rankSkillCategories } from '../skills/skillCategories';
import {
  filterCherryinSkills,
  isSkillLink,
  type SkillDiscoverySource,
  useCherryinSkillCatalog,
  useCherryinSkillEntries,
  useSettledQuery,
  useSkillLinkResolution,
  useSkillListingEntries,
  useSkillsShPopularCatalog,
  useSkillsShSearch,
} from '../skills/useSkillDiscovery';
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
  const trimmed = query.trim();
  const settled = useSettledQuery(query);
  const isSettling = trimmed !== settled;
  const isLink = isSkillLink(trimmed);
  const allowSearchDrag = isSearchFocused || trimmed.length > 0;

  const linkResolution = useSkillLinkResolution(isLink ? settled : '');
  const cherryin = useCherryinSkillCatalog(!isLink && source === 'cherryin');
  const popular = useSkillsShPopularCatalog(!isLink && source === 'skills-sh');
  const skillsShSearch = useSkillsShSearch(settled, !isLink && source === 'skills-sh');
  const toCherryinEntry = useCherryinSkillEntries();
  const toListingEntry = useSkillListingEntries();

  const rankedCategories = useMemo(
    () => rankSkillCategories(cherryin.items.map((skill) => skill.domain)),
    [cherryin.items],
  );
  const keywords = useMemo(() => toSearchKeywords(trimmed), [trimmed]);
  const cherryinEntries = useMemo(
    () =>
      filterCherryinSkills(cherryin.items, keywords, category, rankedCategories.resolve).map(
        toCherryinEntry,
      ),
    [category, cherryin.items, keywords, rankedCategories.resolve, toCherryinEntry],
  );

  const title = category ? formatSkillCategoryLabel(category, t) : SKILL_SOURCE_TITLES[source];

  const isSkillsShSearching = source === 'skills-sh' && trimmed.length > 0;
  const entries = isLink
    ? isSettling
      ? []
      : linkResolution.entries
    : source === 'cherryin'
      ? cherryinEntries
      : isSkillsShSearching
        ? isSettling
          ? []
          : skillsShSearch.items.map(toListingEntry)
        : popular.items.map(toListingEntry);

  const staleNote =
    !isLink && source === 'cherryin' && cherryin.error && cherryin.items.length > 0 ? (
      <Catalog.Retry label={t('common.retry')} onPress={() => void cherryin.refresh()}>
        {t('marketplace.skills.cached')}
      </Catalog.Retry>
    ) : !isLink &&
      source === 'skills-sh' &&
      !isSkillsShSearching &&
      popular.error &&
      popular.items.length > 0 ? (
      <Catalog.Retry label={t('common.retry')} onPress={() => void popular.refresh()}>
        {t('marketplace.skills.cached')}
      </Catalog.Retry>
    ) : null;

  const empty = isLink ? (
    <SkillCatalogState
      error={linkResolution.error}
      hasQuery
      isLoading={isSettling || linkResolution.isLoading}
      onRetry={() => void linkResolution.refetch()}
    />
  ) : source === 'cherryin' ? (
    <SkillCatalogState
      error={cherryin.error}
      hasQuery={trimmed.length > 0 || Boolean(category)}
      isLoading={cherryin.isLoading}
      onRetry={() => void cherryin.refresh()}
    />
  ) : (
    <SkillCatalogState
      error={isSkillsShSearching ? skillsShSearch.error : popular.error}
      hasQuery={isSkillsShSearching}
      isLoading={isSkillsShSearching ? isSettling || skillsShSearch.isLoading : popular.isLoading}
      onRetry={() => void (isSkillsShSearching ? skillsShSearch.refetch() : popular.refresh())}
    />
  );

  const canRefresh = !isLink && (source === 'cherryin' || !isSkillsShSearching);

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
          empty={empty}
          entries={entries}
          header={staleNote}
          onRefresh={
            canRefresh
              ? () => void (source === 'cherryin' ? cherryin.refresh() : popular.refresh())
              : undefined
          }
          refreshing={
            canRefresh && (source === 'cherryin' ? cherryin.isRefreshing : popular.isRefreshing)
          }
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
