import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';

import { CloudModelLock, getCloudModelLockLabelKey } from '@/frontend/components/CloudModelLock';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';

import { getModelPickerBadges } from './modelPickerBadges';
import type { LocalModelPickerGroup } from './modelPickerCloudOffers';
import type { ModelPickerModelItem } from './modelPickerData';
import { buildModelPickerListItems } from './modelPickerListItems';

export function buildLocalModelPickerList(
  groups: readonly LocalModelPickerGroup[],
  {
    onSelect,
    onCloudOffer,
    cloudHeader,
    showBadges,
    t,
  }: {
    onSelect(item: ModelPickerModelItem): void;
    onCloudOffer?(modelId: string): void;
    cloudHeader?: ReactNode;
    showBadges?: boolean;
    t: TFunction;
  },
) {
  const byKey = new Map<string, LocalModelPickerGroup['items'][number]>();
  const listItems = buildModelPickerListItems(
    groups.map(({ items, ...group }) => ({
      ...group,
      content: group.provider.id === CLOUD_PROVIDER_ID ? cloudHeader : undefined,
      items: items.map((item) => {
        byKey.set(item.key, item);
        const display = {
          key: item.key,
          name: item.model.name,
          avatar: { model: item.model, provider: item.provider },
          badges: showBadges ? getModelPickerBadges(item.model, item.isCloudFree) : undefined,
        };
        if ('offer' in item) {
          const { offer } = item;
          const labelKey = getCloudModelLockLabelKey(offer);
          const label = labelKey ? t(labelKey) : undefined;
          return {
            ...display,
            disabled:
              !onCloudOffer || offer.reason === 'unavailable' || offer.reason === 'not_entitled',
            trailing: { content: <CloudModelLock label={label} />, label },
          };
        }
        if (item.paintingIssue) {
          return {
            ...display,
            disabled: true,
            description: t(
              item.paintingIssue === 'unsupported-vertex-image'
                ? 'modelPicker.unsupportedVertexImage'
                : `settings.provider.setup.issues.${item.paintingIssue}`,
            ),
          };
        }
        return { ...display, selectionId: item.modelId };
      }),
    })),
  );

  return {
    listItems,
    onPressRow: (key: string) => {
      const item = byKey.get(key);
      if (!item) return;
      if ('offer' in item) onCloudOffer?.(item.model.modelId);
      else if (!item.paintingIssue) onSelect(item);
    },
  };
}
