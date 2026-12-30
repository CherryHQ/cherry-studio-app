import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import { ActionMenu, Button, Catalog, Glyph, type MenuItem } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { type ReactElement, type ReactNode, useState } from 'react';
import type { ScrollViewProps } from 'react-native';

import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import { useI18n } from '@/frontend/i18n';

import { MarketplaceList } from '../../components/MarketplaceList';
import { renderMarketplaceEntry } from '../../renderMarketplaceEntry';
import { SkillCatalogState } from '../SkillCatalogState';
import { formatSkillCategoryLabel } from '../skillCategories';
import { useSkillCatalogView } from '../useSkillCatalogView';
import { SKILL_SOURCE_TITLES, type SkillDiscoverySource } from '../useSkillDiscovery';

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

  const view = useSkillCatalogView({ category: selectedCategory, query, source });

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
    source === 'cherryin' && view.categories.order.length > 0
      ? [
          {
            label: t('marketplace.skills.all'),
            testID: 'marketplace-skill-category-all',
            value: '',
          },
          ...view.categories.order.map((domain) => ({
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
      value={view.activeCategory}
    />
  );

  const staleNote = view.isStale ? (
    <Catalog.Retry label={t('common.retry')} onPress={view.onRetry}>
      {t('marketplace.skills.cached')}
    </Catalog.Retry>
  ) : null;

  const emptyState = (
    <SkillCatalogState
      error={view.error}
      hasQuery={view.isLink || view.hasQuery || Boolean(view.activeCategory)}
      isLoading={view.isLoading}
      onRetry={view.onRetry}
    />
  );

  if (view.isLink || source === 'skills-sh' || view.hasQuery || view.activeCategory) {
    return (
      <MarketplaceList
        alwaysBounceVertical={alwaysBounceVertical}
        contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
        empty={emptyState}
        entries={view.entries}
        header={
          view.isLink ? (
            topHeader
          ) : (
            <ContentStack gap="group">
              {topHeader}
              {browseHeader}
              {filterBar}
              {staleNote}
            </ContentStack>
          )
        }
        onRefresh={view.onRefresh}
        refreshing={view.isRefreshing}
        testID="marketplace-skills"
      />
    );
  }

  return (
    <Catalog.Browse
      alwaysBounceVertical={alwaysBounceVertical}
      bottomClearance={dockClearance}
      contentInsetAdjustmentBehavior={contentInsetAdjustmentBehavior}
      empty={view.cherryinSections.length ? null : emptyState}
      header={
        <>
          {topHeader}
          {browseHeader}
          {filterBar}
          {staleNote}
        </>
      }
      onRefresh={view.onRefresh}
      refreshing={view.isRefreshing}
      testID="marketplace-skills"
    >
      {view.cherryinSections.map(({ entries, id }) => (
        <Catalog.Preview
          entries={entries}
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
