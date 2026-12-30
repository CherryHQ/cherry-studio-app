import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useDebouncedValue } from '@/frontend/hooks/useDebouncedValue';
import { useI18n } from '@/frontend/i18n';
import { matchesSearchKeywords } from '@/frontend/utils/search';
import type {
  CherryinSkill,
  SkillMarketplaceCatalogSnapshot,
} from '@/shared/contracts/skillMarketplace';
import type { SkillListing } from '@/shared/contracts/skills';
import {
  cherryinSkillUrl,
  marketplaceText,
  parseCherryinSkillUrl,
} from '@/shared/utils/cherryinSkills';

import type { MarketplaceEntry } from '../renderMarketplaceEntry';

export type SkillDiscoverySource = 'cherryin' | 'skills-sh';

export const SKILL_SOURCE_TITLES = {
  cherryin: 'CherryIN',
  'skills-sh': 'skills.sh',
} as const satisfies Record<SkillDiscoverySource, string>;

const SEARCH_DEBOUNCE_MS = 300;
const SKILL_CATALOG_STALE_MS = 60 * 60_000;

const CHERRYIN_SAVED_KEY = ['skills', 'cherryin-catalog', 'saved'] as const;
const CHERRYIN_REMOTE_KEY = ['skills', 'cherryin-catalog', 'remote'] as const;
const POPULAR_SAVED_KEY = ['skills', 'skills-sh-popular', 'saved'] as const;
const POPULAR_REMOTE_KEY = ['skills', 'skills-sh-popular', 'remote'] as const;

export const isSkillLink = (query: string) => /^https:\/\//i.test(query);

/** Settles the typed query so remote search runs once per pause rather than per keystroke. */
export function useSettledQuery(query: string) {
  const trimmed = query.trim();
  const settled = useDebouncedValue(trimmed, SEARCH_DEBOUNCE_MS);
  return trimmed ? settled : '';
}

function useCachedSkillCatalog<TItem>({
  enabled,
  readCached,
  refreshRemote,
  remoteKey,
  savedKey,
}: {
  enabled: boolean;
  readCached: () => Promise<SkillMarketplaceCatalogSnapshot<TItem> | null>;
  refreshRemote: (
    onProgress?: (items: TItem[]) => void,
    signal?: AbortSignal,
  ) => Promise<SkillMarketplaceCatalogSnapshot<TItem>>;
  remoteKey: readonly string[];
  savedKey: readonly string[];
}) {
  const queryClient = useQueryClient();
  const [mountTime] = useState(() => Date.now());
  const [partialItems, setPartialItems] = useState<TItem[] | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<unknown>(null);

  const saved = useQuery({
    queryKey: savedKey,
    queryFn: readCached,
    enabled,
    networkMode: 'always',
    staleTime: Infinity,
    retry: false,
  });

  const savedSnapshot = saved.data ?? null;
  const isSavedFresh = Boolean(
    savedSnapshot &&
    savedSnapshot.items.length > 0 &&
    mountTime - savedSnapshot.fetchedAt < SKILL_CATALOG_STALE_MS,
  );

  const remote = useQuery({
    queryKey: remoteKey,
    queryFn: async ({ signal }) => {
      const snapshot = await refreshRemote(savedSnapshot ? undefined : setPartialItems, signal);
      setPartialItems(null);
      queryClient.setQueryData(savedKey, snapshot);
      return snapshot;
    },
    enabled: enabled && saved.isFetched && !isSavedFresh,
    staleTime: SKILL_CATALOG_STALE_MS,
    gcTime: SKILL_CATALOG_STALE_MS,
    retry: false,
  });

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    setRefreshError(null);
    try {
      const snapshot = await refreshRemote(
        savedSnapshot || remote.data ? undefined : setPartialItems,
      );
      setPartialItems(null);
      queryClient.setQueryData(savedKey, snapshot);
      queryClient.setQueryData(remoteKey, snapshot);
      return snapshot;
    } catch (error) {
      setRefreshError(error);
      return null;
    } finally {
      setIsRefreshing(false);
    }
  }, [queryClient, refreshRemote, remote.data, remoteKey, savedKey, savedSnapshot]);

  const snapshot = remote.data ?? savedSnapshot;
  const items = snapshot?.items ?? partialItems ?? [];

  return {
    error: refreshError ?? remote.error ?? saved.error,
    isLoading:
      enabled && items.length === 0 && (saved.isPending || remote.isPending || isRefreshing),
    isRefreshing,
    items,
    refresh,
  };
}

/**
 * Loads the persisted CherryIN catalog first, skips network work inside the TTL,
 * and refreshes in the background when expired. Cold starts stream early pages into view.
 */
export function useCherryinSkillCatalog(enabled = true) {
  const skills = useBackendModule('skills');
  const readCached = useCallback(() => skills.readCachedCherryinCatalog(), [skills]);
  const refreshRemote = useCallback(
    (onProgress?: (items: CherryinSkill[]) => void, signal?: AbortSignal) =>
      skills.refreshCherryinCatalog(onProgress ? { onProgress } : undefined, signal),
    [skills],
  );
  const catalog = useCachedSkillCatalog({
    enabled,
    readCached,
    refreshRemote,
    remoteKey: CHERRYIN_REMOTE_KEY,
    savedKey: CHERRYIN_SAVED_KEY,
  });
  const items = useMemo(
    () => [...catalog.items].sort((a, b) => b.downloads - a.downloads),
    [catalog.items],
  );
  return { ...catalog, items };
}

/** Loads cached skills.sh all-time popular listings first and refreshes after the TTL. */
export function useSkillsShPopularCatalog(enabled = true) {
  const skills = useBackendModule('skills');
  const readCached = useCallback(() => skills.readCachedPopular(), [skills]);
  const refreshRemote = useCallback(
    (_onProgress?: (items: SkillListing[]) => void, signal?: AbortSignal) =>
      skills.refreshPopular(signal),
    [skills],
  );
  return useCachedSkillCatalog({
    enabled,
    readCached,
    refreshRemote,
    remoteKey: POPULAR_REMOTE_KEY,
    savedKey: POPULAR_SAVED_KEY,
  });
}

/** Remote keyword search against skills.sh. */
export function useSkillsShSearch(search: string, enabled: boolean) {
  const skills = useBackendModule('skills');
  const query = useQuery({
    queryKey: ['skills', 'skills-sh-search', search],
    queryFn: ({ signal }) => skills.searchSkillsSh(search, signal),
    enabled: enabled && search.length > 0 && !isSkillLink(search),
    retry: false,
    staleTime: 5 * 60_000,
  });
  return {
    error: query.error,
    isLoading: query.isPending,
    items: query.data ?? [],
    refetch: query.refetch,
  };
}

type LinkResolutionItem = {
  candidateId?: string;
  description: string;
  domain?: string | null;
  githubRepoUrl?: string | null;
  icon?: string | null;
  marketplaceId?: string;
  name: string;
  sourceUrl?: string | null;
  url: string;
};

/** Resolves a pasted CherryIN, skills.sh, or GitHub URL directly to its installable entries. */
export function useSkillLinkResolution(search: string) {
  const { locale } = useI18n();
  const skills = useBackendModule('skills');
  const openEntry = useOpenSkillMarketplaceResult();
  const enabled = isSkillLink(search);

  const query = useQuery({
    queryKey: ['skills', 'discover-link', search, locale],
    queryFn: async ({ signal }): Promise<LinkResolutionItem[]> => {
      const cherryin = parseCherryinSkillUrl(search);
      if (cherryin) {
        const detail = await skills.getCherryin(cherryin.id, signal);
        return [
          {
            description: marketplaceText(detail.description, locale),
            domain: detail.domain,
            githubRepoUrl: detail.githubRepoUrl,
            icon: detail.icon,
            marketplaceId: detail.id,
            name: marketplaceText(detail.name, locale),
            sourceUrl: detail.sourceUrl,
            url: cherryinSkillUrl(detail.id),
          },
        ];
      }
      const candidates = await skills.resolve(search, signal);
      return candidates.map((candidate) => ({
        candidateId: candidate.candidateId,
        description: candidate.description,
        name: candidate.name,
        sourceUrl: candidate.source.url,
        url: candidate.source.url!,
      }));
    },
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
  });

  const entries: MarketplaceEntry[] = (query.data ?? []).map((item) => ({
    description: item.description,
    domain: item.domain,
    githubRepoUrl: item.githubRepoUrl,
    icon: item.icon,
    key: item.url,
    kind: 'skill',
    onPress: () => openEntry(item),
    sourceUrl: item.sourceUrl ?? item.url,
    testID: `marketplace-skill-${item.marketplaceId ?? item.url}`,
    title: item.name,
  }));

  return {
    entries,
    error: query.error,
    isLoading: enabled && query.isPending,
    refetch: query.refetch,
  };
}

function useOpenSkillMarketplaceResult() {
  const router = useRouter();
  return useCallback(
    (result: {
      candidateId?: string;
      description: string;
      marketplaceId?: string;
      name: string;
      url: string;
    }) => {
      if (result.marketplaceId) {
        router.push({
          pathname: '/skills/marketplace/[marketplaceId]',
          params: { marketplaceId: result.marketplaceId },
        });
      } else {
        router.push({
          pathname: '/skills/candidate',
          params: {
            candidateId: result.candidateId,
            description: result.description,
            name: result.name,
            url: result.url,
          },
        });
      }
    },
    [router],
  );
}

export function useCherryinSkillEntries() {
  const { locale } = useI18n();
  const open = useOpenSkillMarketplaceResult();
  return useCallback(
    (skill: CherryinSkill): MarketplaceEntry => {
      const name = marketplaceText(skill.name, locale);
      const description = marketplaceText(skill.description, locale);
      const url = cherryinSkillUrl(skill.id);
      return {
        description,
        domain: skill.domain,
        githubRepoUrl: skill.githubRepoUrl,
        icon: skill.icon,
        key: skill.id,
        kind: 'skill',
        onPress: () => open({ description, marketplaceId: skill.id, name, url }),
        sourceUrl: skill.sourceUrl,
        testID: `marketplace-skill-${skill.id}`,
        title: name,
      };
    },
    [locale, open],
  );
}

export function useSkillListingEntries() {
  const open = useOpenSkillMarketplaceResult();
  return useCallback(
    (listing: SkillListing): MarketplaceEntry => ({
      description: listing.source,
      key: listing.url,
      kind: 'skill',
      onPress: () => open({ description: listing.source, name: listing.name, url: listing.url }),
      sourceUrl: listing.url,
      testID: `marketplace-skill-${listing.url}`,
      title: listing.name,
    }),
    [open],
  );
}

export function filterCherryinSkills(
  items: readonly CherryinSkill[],
  keywords: readonly string[],
  category: string,
  resolveCategory: (domain: string) => string,
): CherryinSkill[] {
  return items.filter((skill) => {
    if (category && resolveCategory(skill.domain) !== category) return false;
    if (!keywords.length) return true;
    return matchesSearchKeywords(keywords, [
      skill.name.en,
      skill.name.zh ?? undefined,
      skill.description.en,
      skill.description.zh ?? undefined,
      skill.author,
      skill.githubRepoUrl ?? undefined,
      ...skill.tags,
    ]);
  });
}

export function groupCherryinSkillsByCategory(
  items: readonly CherryinSkill[],
  order: readonly string[],
  resolveCategory: (domain: string) => string,
): { id: string; skills: CherryinSkill[] }[] {
  const grouped = new Map<string, CherryinSkill[]>(order.map((id) => [id, []]));
  for (const skill of items) {
    const id = resolveCategory(skill.domain);
    const bucket = grouped.get(id);
    if (bucket) bucket.push(skill);
    else grouped.set(id, [skill]);
  }
  return [...grouped]
    .filter(([, skills]) => skills.length > 0)
    .map(([id, skills]) => ({ id, skills }));
}
