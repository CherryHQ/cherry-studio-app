import { matchesSearchKeywords } from '@/frontend/utils/search';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import type { ProviderCatalogEntry } from '@/shared/contracts/providers';
import type { Provider } from '@/shared/data/types/provider';

export type ProviderListItem =
  | { id: string; kind: 'header'; isFirst: boolean; title: string }
  | {
      id: string;
      kind: 'provider';
      provider: Provider;
      groupId: 'pinned' | 'enabled' | 'disabled';
      groupIndex: number;
      groupSize: number;
      isEnabled: boolean;
      isFirst: boolean;
      isLast: boolean;
      isPending: boolean;
      isPinned: boolean;
      /** The list's final row, which closes an organization's locked group. */
      endsList?: boolean;
    }
  | {
      id: string;
      kind: 'catalog';
      entry: ProviderCatalogEntry;
      isFirst: boolean;
      isLast: boolean;
    };

export type ProviderListModel = {
  disabledMovable: Provider[];
  disabledMovableIds: string[];
  enabledMovable: Provider[];
  enabledMovableIds: string[];
  providerItems: ProviderListItem[];
};

type BuildProviderListModelInput = {
  canEditProviders: boolean;
  catalogEntries: readonly ProviderCatalogEntry[];
  disabledTitle: (count: number) => string;
  enabledTitle: (count: number) => string;
  isEnterprise: boolean;
  keywords: readonly string[];
  pendingProviderStates: ReadonlyMap<string, boolean>;
  savedProviders: readonly Provider[];
};

export function buildProviderListModel({
  canEditProviders,
  catalogEntries,
  disabledTitle,
  enabledTitle,
  isEnterprise,
  keywords,
  pendingProviderStates,
  savedProviders,
}: BuildProviderListModelInput): ProviderListModel {
  const isFiltering = keywords.length > 0;
  const savedProviderIds = new Set(savedProviders.map((provider) => provider.id));

  const visibleSavedProviders = savedProviders.filter(
    (provider) =>
      (provider.id !== CLOUD_PROVIDER_ID || !isEnterprise) &&
      (!isFiltering || matchesSearchKeywords(keywords, [provider.name, provider.presetProviderId])),
  );

  const enabledProviders = visibleSavedProviders.filter((provider) => provider.isEnabled);
  const disabledProviders = visibleSavedProviders.filter((provider) => !provider.isEnabled);

  const enabledMovable = enabledProviders.filter((provider) => provider.id !== CLOUD_PROVIDER_ID);
  const disabledMovable = disabledProviders.filter((provider) => provider.id !== CLOUD_PROVIDER_ID);

  const unimportedCatalogEntries = canEditProviders
    ? catalogEntries.filter(
        (entry) =>
          !entry.isInstalled &&
          !savedProviderIds.has(entry.id) &&
          entry.id !== CLOUD_PROVIDER_ID &&
          (!isFiltering ||
            matchesSearchKeywords(keywords, [entry.name, entry.id, entry.description])),
      )
    : [];

  const orderedCatalogEntries = [
    ...unimportedCatalogEntries.filter((entry) => entry.isRecommended),
    ...unimportedCatalogEntries.filter((entry) => !entry.isRecommended),
  ];

  const items: ProviderListItem[] = [];

  if (enabledProviders.length > 0) {
    items.push({
      id: 'enabled',
      kind: 'header',
      isFirst: true,
      title: enabledTitle(enabledProviders.length),
    });

    let movableCursor = 0;
    enabledProviders.forEach((provider, index) => {
      const isPinned = provider.id === CLOUD_PROVIDER_ID;
      const groupIndex = isPinned ? 0 : movableCursor++;
      items.push({
        id: provider.id,
        kind: 'provider',
        provider,
        groupId: isPinned ? 'pinned' : 'enabled',
        groupIndex,
        groupSize: isPinned ? 1 : enabledMovable.length,
        isEnabled: pendingProviderStates.get(provider.id) ?? provider.isEnabled,
        isFirst: index === 0,
        isLast: index === enabledProviders.length - 1,
        isPending: pendingProviderStates.has(provider.id),
        isPinned,
      });
    });
  }

  const totalDisabledCount = disabledProviders.length + orderedCatalogEntries.length;
  if (totalDisabledCount > 0) {
    items.push({
      id: 'disabled',
      kind: 'header',
      isFirst: items.length === 0,
      title: disabledTitle(totalDisabledCount),
    });

    let movableCursor = 0;
    disabledProviders.forEach((provider, index) => {
      const isPinned = provider.id === CLOUD_PROVIDER_ID;
      const groupIndex = isPinned ? 0 : movableCursor++;
      items.push({
        id: provider.id,
        kind: 'provider',
        provider,
        groupId: isPinned ? 'pinned' : 'disabled',
        groupIndex,
        groupSize: isPinned ? 1 : disabledMovable.length,
        isEnabled: pendingProviderStates.get(provider.id) ?? provider.isEnabled,
        isFirst: index === 0,
        isLast: index === disabledProviders.length - 1 && orderedCatalogEntries.length === 0,
        isPending: pendingProviderStates.has(provider.id),
        isPinned,
      });
    });

    orderedCatalogEntries.forEach((entry, index) => {
      items.push({
        id: entry.id,
        kind: 'catalog',
        entry,
        isFirst: disabledProviders.length === 0 && index === 0,
        isLast: index === orderedCatalogEntries.length - 1,
      });
    });
  }

  const last = items.at(-1);
  if (last?.kind === 'provider') {
    last.endsList = true;
  }

  return {
    disabledMovable,
    disabledMovableIds: disabledMovable.map((provider) => provider.id),
    enabledMovable,
    enabledMovableIds: enabledMovable.map((provider) => provider.id),
    providerItems: items,
  };
}
