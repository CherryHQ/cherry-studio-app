import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import {
  ActionMenu,
  Button,
  Catalog,
  ContentState,
  EmptyIllustration,
  Glyph,
  type MenuItem,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { type ReactElement, type ReactNode, useMemo, useState } from 'react';
import type { ScrollViewProps } from 'react-native';

import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import { useI18n } from '@/frontend/i18n';
import { toSearchKeywords } from '@/frontend/utils/search';
import { formatSkillError, type SkillFeedbackMessage } from '@/frontend/utils/skillFeedback';
import { isSkillsError } from '@/shared/contracts/skills';

import { MarketplaceList } from '../../components/MarketplaceList';
import { renderMarketplaceEntry } from '../../renderMarketplaceEntry';
import { formatSkillCategoryLabel, rankSkillCategories } from '../skillCategories';
import {
  filterCherryinSkills,
  groupCherryinSkillsByCategory,
  isSkillLink,
  type SkillDiscoverySource,
  useCherryinSkillCatalog,
  useCherryinSkillEntries,
  useSettledQuery,
  useSkillLinkResolution,
  useSkillListingEntries,
  useSkillsShPopularCatalog,
  useSkillsShSearch,
} from '../useSkillDiscovery';

export const SKILL_SOURCE_TITLES = {
  cherryin: 'CherryIN',
  'skills-sh': 'skills.sh',
} as const satisfies Record<SkillDiscoverySource, string>;

/**
 * Cached Skill marketplace aligned with desktop: CherryIN groups dynamically by domain with
 * instant local filtering, skills.sh serves a cached leaderboard plus remote search, and a
 * pasted link resolves directly to its package.
 */
export function MarketplaceSkills({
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
  const { t } = useI18n();
  const router = useRouter();
  const dockClearance = useRootNavigationDockClearance();
  const [source, setSource] = useState<SkillDiscoverySource>('cherryin');
  const [selectedCategory, setSelectedCategory] = useState('');

  const trimmed = query.trim();
  const settled = useSettledQuery(query);
  const isSettling = trimmed !== settled;
  const isLink = isSkillLink(trimmed);
  const hasQuery = trimmed.length > 0;

  const linkResolution = useSkillLinkResolution(isLink ? settled : '');
  const cherryin = useCherryinSkillCatalog(!isLink && source === 'cherryin');
  const popular = useSkillsShPopularCatalog(!isLink && source === 'skills-sh');
  const skillsShSearch = useSkillsShSearch(settled, !isLink && source === 'skills-sh');
  const toCherryinEntry = useCherryinSkillEntries();
  const toListingEntry = useSkillListingEntries();

  const categories = useMemo(
    () => rankSkillCategories(cherryin.items.map((skill) => skill.domain)),
    [cherryin.items],
  );
  const activeCategory =
    source === 'cherryin' && categories.order.includes(selectedCategory) ? selectedCategory : '';
  const keywords = useMemo(() => toSearchKeywords(trimmed), [trimmed]);
  const filteredCherryin = useMemo(
    () => filterCherryinSkills(cherryin.items, keywords, activeCategory, categories.resolve),
    [activeCategory, categories.resolve, cherryin.items, keywords],
  );
  const cherryinSections = useMemo(
    () => groupCherryinSkillsByCategory(filteredCherryin, categories.order, categories.resolve),
    [categories.order, categories.resolve, filteredCherryin],
  );

  const sourceMenuItems: MenuItem[] = (
    Object.keys(SKILL_SOURCE_TITLES) as SkillDiscoverySource[]
  ).map((id) => ({
    checked: source === id,
    id,
    label: SKILL_SOURCE_TITLES[id],
    onPress: () => {
      setSource(id);
      setSelectedCategory('');
    },
  }));

  const sourcePicker = (
    <ActionMenu items={sourceMenuItems}>
      <Button
        accessibilityLabel={t('marketplace.skills.sourcePicker', {
          name: SKILL_SOURCE_TITLES[source],
        })}
        shape="pill"
        size="xs"
        testID="marketplace-skill-source-picker"
        variant="secondary"
      >
        <Button.Label>{SKILL_SOURCE_TITLES[source]}</Button.Label>
        <Glyph icon={ChevronDownIcon} size="caption" tone="muted" />
      </Button>
    </ActionMenu>
  );

  const categoryItems =
    source === 'cherryin' && categories.order.length > 0
      ? [
          {
            label: t('marketplace.skills.all'),
            testID: 'marketplace-skill-category-all',
            value: '',
          },
          ...categories.order.map((domain) => ({
            label: formatSkillCategoryLabel(domain, t),
            testID: `marketplace-skill-category-${domain}`,
            value: domain,
          })),
        ]
      : [];

  const filterBar = (
    <Catalog.FilterBar
      accessibilityLabel={t('marketplace.skills.categories')}
      items={categoryItems}
      leading={sourcePicker}
      onValueChange={setSelectedCategory}
      testID="marketplace-skill-filters"
      value={activeCategory}
    />
  );

  if (isLink) {
    return (
      <MarketplaceList
        alwaysBounceVertical={alwaysBounceVertical}
        contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
        empty={
          <SkillCatalogState
            error={linkResolution.error}
            hasQuery
            isLoading={isSettling || linkResolution.isLoading}
            onRetry={() => void linkResolution.refetch()}
          />
        }
        entries={isSettling ? [] : linkResolution.entries}
        header={topHeader}
        testID="marketplace-skills"
      />
    );
  }

  if (source === 'skills-sh') {
    const isSearching = hasQuery;
    const entries = isSearching
      ? isSettling
        ? []
        : skillsShSearch.items.map(toListingEntry)
      : popular.items.map(toListingEntry);
    const staleNote =
      !isSearching && popular.error && popular.items.length > 0 ? (
        <Catalog.Retry label={t('common.retry')} onPress={() => void popular.refresh()}>
          {t('marketplace.skills.cached')}
        </Catalog.Retry>
      ) : null;
    return (
      <MarketplaceList
        alwaysBounceVertical={alwaysBounceVertical}
        contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
        empty={
          <SkillCatalogState
            error={isSearching ? skillsShSearch.error : popular.error}
            hasQuery={isSearching}
            isLoading={isSearching ? isSettling || skillsShSearch.isLoading : popular.isLoading}
            onRetry={() => void (isSearching ? skillsShSearch.refetch() : popular.refresh())}
          />
        }
        entries={entries}
        header={
          <ContentStack gap="group">
            {topHeader}
            {browseHeader}
            {filterBar}
            {staleNote}
          </ContentStack>
        }
        onRefresh={!isSearching ? () => void popular.refresh() : undefined}
        refreshing={!isSearching && popular.isRefreshing}
        testID="marketplace-skills"
      />
    );
  }

  const staleNote =
    cherryin.error && cherryin.items.length > 0 ? (
      <Catalog.Retry label={t('common.retry')} onPress={() => void cherryin.refresh()}>
        {t('marketplace.skills.cached')}
      </Catalog.Retry>
    ) : null;

  const emptyState = (
    <SkillCatalogState
      error={cherryin.error}
      hasQuery={hasQuery || Boolean(activeCategory)}
      isLoading={cherryin.isLoading}
      onRetry={() => void cherryin.refresh()}
    />
  );

  if (hasQuery || activeCategory) {
    return (
      <MarketplaceList
        alwaysBounceVertical={alwaysBounceVertical}
        contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
        empty={emptyState}
        entries={filteredCherryin.map(toCherryinEntry)}
        header={
          <ContentStack gap="group">
            {topHeader}
            {browseHeader}
            {filterBar}
            {staleNote}
          </ContentStack>
        }
        onRefresh={() => void cherryin.refresh()}
        refreshing={cherryin.isRefreshing}
        testID="marketplace-skills"
      />
    );
  }

  return (
    <Catalog.Browse
      alwaysBounceVertical={alwaysBounceVertical}
      bottomClearance={dockClearance}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      empty={cherryinSections.length ? null : emptyState}
      header={
        <>
          {topHeader}
          {browseHeader}
          {filterBar}
          {staleNote}
        </>
      }
      onRefresh={() => void cherryin.refresh()}
      refreshing={cherryin.isRefreshing}
      testID="marketplace-skills"
    >
      {cherryinSections.map(({ id, skills: members }) => (
        <Catalog.Preview
          entries={members.map(toCherryinEntry)}
          key={id}
          onOpen={() =>
            router.push({
              pathname: '/skills/browse',
              params: { category: id, id: 'cherryin', kind: 'skills' },
            })
          }
          renderEntry={renderMarketplaceEntry}
          testID={`marketplace-skill-section-${id}`}
          title={formatSkillCategoryLabel(id, t)}
        />
      ))}
    </Catalog.Browse>
  );
}

/** Loading, failure, or empty state for one Skill catalog view. */
export function SkillCatalogState({
  error,
  hasQuery = false,
  isLoading,
  onRetry,
}: {
  error: unknown;
  hasQuery?: boolean;
  isLoading: boolean;
  onRetry: () => void;
}) {
  const { t, format } = useI18n();
  if (isLoading) return <ContentState.Loading title={t('skills.loading')} />;
  if (error) {
    const message: SkillFeedbackMessage = isSkillsError(error)
      ? formatSkillError(error, t, format)
      : { title: t('skills.error.search-unavailable') };
    return (
      <ContentState.Error
        description={message.description}
        primaryAction={{ children: t('common.retry'), onPress: onRetry }}
        title={message.title}
      />
    );
  }
  return (
    <ContentState.Empty
      icon={<EmptyIllustration scene={hasQuery ? 'search' : 'collection'} size="panel" />}
      title={t('skills.discover.empty')}
    />
  );
}
