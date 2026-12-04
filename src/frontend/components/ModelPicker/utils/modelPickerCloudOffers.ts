import { toCloudModelPreview, type CloudModelOffer } from '@/frontend/appShell/cloud';
import { matchesSearchKeywords } from '@/frontend/utils/search';
import { CLOUD_PROVIDER_ID, CLOUD_PROVIDER_NAME } from '@/shared/contracts/cloud';
import { MODEL_CAPABILITY } from '@/shared/data/types/model';

import {
  matchesModelPickerCapabilityFilters,
  type ModelPickerCapabilityFilter,
} from './modelPickerBadges';
import type { ModelPickerGroup, ModelPickerModelItem } from './modelPickerData';

type ModelPickerOfferItem = {
  offer: CloudModelOffer;
  isCloudFree: boolean;
  key: string;
  model: ReturnType<typeof toCloudModelPreview>;
  provider: ModelPickerGroup['provider'];
};

export type LocalModelPickerGroup = Omit<ModelPickerGroup, 'items'> & {
  excludeFromFastScroll?: boolean;
  items: readonly (ModelPickerModelItem | ModelPickerOfferItem)[];
};

export const EMPTY_CHERRY_AI_GROUP: ModelPickerGroup = {
  items: [],
  key: `provider:${CLOUD_PROVIDER_ID}`,
  provider: { id: CLOUD_PROVIDER_ID, name: CLOUD_PROVIDER_NAME },
  title: CLOUD_PROVIDER_NAME,
};

function isImageOnlyCloudOffer(offer: CloudModelOffer): boolean {
  return offer.model.capabilities.includes(MODEL_CAPABILITY.IMAGE_GENERATION);
}

/** Locked offers are browse-only, even if an earlier account left a selectable local row. */
export function addCloudOffers(
  groups: readonly ModelPickerGroup[],
  offers: ReadonlyMap<string, CloudModelOffer>,
  keywords: readonly string[],
  selectedBadge: ModelPickerCapabilityFilter | null,
  amdName: string,
  excludeImageOnly = false,
): readonly LocalModelPickerGroup[] {
  const locked: ModelPickerOfferItem[] = [];
  for (const offer of offers.values()) {
    if (!offer.reason) continue;
    if (excludeImageOnly && isImageOnlyCloudOffer(offer)) continue;
    const model = toCloudModelPreview(offer.model);
    if (
      !matchesSearchKeywords(keywords, [
        model.modelId,
        model.name,
        CLOUD_PROVIDER_NAME,
        ...(offer.isAmd ? [amdName] : []),
      ])
    )
      continue;
    if (
      selectedBadge &&
      !matchesModelPickerCapabilityFilters(model, [selectedBadge], offer.model.is_free)
    )
      continue;
    locked.push({
      offer,
      isCloudFree: offer.model.is_free,
      key: `${model.id}:provider`,
      model,
      provider: EMPTY_CHERRY_AI_GROUP.provider,
    });
  }
  const group = groups.find((group) => group.provider.id === CLOUD_PROVIDER_ID);
  const available =
    group?.items.filter((item) => {
      const offer = offers.get(item.model.modelId);
      return offer && !offer.reason;
    }) ?? [];
  const items = [...locked, ...available];
  if (!group) return items.length ? [{ ...EMPTY_CHERRY_AI_GROUP, items }, ...groups] : groups;
  return groups.flatMap<LocalModelPickerGroup>((item) =>
    item !== group ? [item] : items.length ? [{ ...item, items }] : [],
  );
}
