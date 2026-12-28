import { useMemo } from 'react';

import { toSearchKeywords } from '@/frontend/utils/search';

import type { MarketplaceEntry } from '../renderMarketplaceEntry';
import { rankSkillCategories } from './skillCategories';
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
} from './useSkillDiscovery';

/**
 * Shared Skill marketplace state orchestration for both the main Marketplace tab and
 * `/skills/browse`, combining CherryIN local filtering, skills.sh browse/search, and link resolution.
 */
export function useSkillCatalogView({
  category,
  query,
  source,
}: {
  category: string;
  query: string;
  source: SkillDiscoverySource;
}) {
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
    source === 'cherryin' && categories.order.includes(category) ? category : '';
  const keywords = useMemo(() => toSearchKeywords(trimmed), [trimmed]);
  const filteredCherryin = useMemo(
    () => filterCherryinSkills(cherryin.items, keywords, activeCategory, categories.resolve),
    [activeCategory, categories.resolve, cherryin.items, keywords],
  );
  const cherryinSections = useMemo(
    () =>
      groupCherryinSkillsByCategory(filteredCherryin, categories.order, categories.resolve).map(
        ({ id, skills }) => ({ id, entries: skills.map(toCherryinEntry) }),
      ),
    [categories.order, categories.resolve, filteredCherryin, toCherryinEntry],
  );

  const isSkillsShSearching = source === 'skills-sh' && hasQuery;
  const entries: MarketplaceEntry[] = isLink
    ? isSettling
      ? []
      : linkResolution.entries
    : source === 'cherryin'
      ? filteredCherryin.map(toCherryinEntry)
      : isSkillsShSearching
        ? isSettling
          ? []
          : skillsShSearch.items.map(toListingEntry)
        : popular.items.map(toListingEntry);

  const error = isLink
    ? linkResolution.error
    : source === 'cherryin'
      ? cherryin.error
      : isSkillsShSearching
        ? skillsShSearch.error
        : popular.error;

  const isLoading = isLink
    ? isSettling || linkResolution.isLoading
    : source === 'cherryin'
      ? cherryin.isLoading
      : isSkillsShSearching
        ? isSettling || skillsShSearch.isLoading
        : popular.isLoading;

  const isStale =
    !isLink &&
    ((source === 'cherryin' && Boolean(cherryin.error) && cherryin.items.length > 0) ||
      (source === 'skills-sh' &&
        !isSkillsShSearching &&
        Boolean(popular.error) &&
        popular.items.length > 0));

  const canRefresh = !isLink && (source === 'cherryin' || !isSkillsShSearching);
  const isRefreshing =
    canRefresh && (source === 'cherryin' ? cherryin.isRefreshing : popular.isRefreshing);
  const onRefresh = canRefresh
    ? () => void (source === 'cherryin' ? cherryin.refresh() : popular.refresh())
    : undefined;
  const onRetry = () => {
    if (isLink) void linkResolution.refetch();
    else if (source === 'cherryin') void cherryin.refresh();
    else if (isSkillsShSearching) void skillsShSearch.refetch();
    else void popular.refresh();
  };

  return {
    activeCategory,
    categories,
    cherryinSections,
    entries,
    error,
    hasQuery,
    isLink,
    isLoading,
    isRefreshing,
    isStale,
    onRefresh,
    onRetry,
  };
}
