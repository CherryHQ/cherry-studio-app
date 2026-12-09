import type { IconPickerItem, IconPickerSection } from '@cherrystudio/ui/components';
import { PROVIDER_ICONS, type ProviderIconKey } from '@cherrystudio/ui/icons/providers';

import { BrandAvatar, BrandAvatarIcon } from '@/frontend/components/Avatar';
import type { ProviderCatalogEntry } from '@/shared/contracts/providers';

export function formatBuiltInIconLabel(iconId: string): string {
  return iconId
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => (part.length <= 2 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))
    .join(' ');
}

function createIconItem(
  iconId: ProviderIconKey,
  catalogEntry?: ProviderCatalogEntry,
): IconPickerItem<ProviderIconKey> {
  const label = catalogEntry?.name ?? formatBuiltInIconLabel(iconId);
  const iconSource = PROVIDER_ICONS[iconId];
  const keywords = label.toLowerCase() !== iconId.toLowerCase() ? [iconId] : undefined;

  return {
    accessibilityLabel: label,
    keywords,
    label,
    renderIcon: ({ size }) => (
      <BrandAvatar label={label} size={size}>
        <BrandAvatarIcon displayContext="provider" recyclingKey={iconId} source={iconSource} />
      </BrandAvatar>
    ),
    value: iconId,
  };
}

export function buildProviderBuiltInIconSections({
  allTitle,
  catalogEntries,
  recommendedTitle,
}: {
  allTitle: string;
  catalogEntries: readonly ProviderCatalogEntry[];
  recommendedTitle: string;
}): readonly IconPickerSection<ProviderIconKey>[] {
  const catalogById = new Map(catalogEntries.map((entry) => [entry.id, entry]));
  const allIconIds = Object.keys(PROVIDER_ICONS) as ProviderIconKey[];

  const recommendedItems: IconPickerItem<ProviderIconKey>[] = [];
  const seenRecommended = new Set<ProviderIconKey>();

  for (const entry of catalogEntries) {
    if (!entry.isRecommended || !(entry.id in PROVIDER_ICONS)) {
      continue;
    }
    const iconId = entry.id as ProviderIconKey;
    if (seenRecommended.has(iconId)) {
      continue;
    }
    seenRecommended.add(iconId);
    recommendedItems.push(createIconItem(iconId, entry));
  }

  const allItems = allIconIds
    .map((iconId) => createIconItem(iconId, catalogById.get(iconId)))
    .sort((a, b) => (a.label ?? a.value).localeCompare(b.label ?? b.value));

  const sections: IconPickerSection<ProviderIconKey>[] = [];
  if (recommendedItems.length > 0) {
    sections.push({
      id: 'recommended',
      items: recommendedItems,
      title: recommendedTitle,
    });
  }

  sections.push({
    id: 'all',
    items: allItems,
    title: allTitle,
  });

  return sections;
}
