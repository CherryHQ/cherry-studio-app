import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';

import {
  CloudModelLock,
  CloudModelTag,
  getCloudModelLockLabelKey,
} from '@/frontend/components/CloudModelLock';
import { CLOUD_AUTO_MODEL_ID, CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';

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
    cloudPlanNames,
    showBadges,
    t,
  }: {
    onSelect(item: ModelPickerModelItem): void;
    onCloudOffer?(modelId: string): void;
    cloudHeader?: ReactNode;
    cloudPlanNames?: ReadonlyMap<string, string>;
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
        const autoDescription =
          item.model.providerId === CLOUD_PROVIDER_ID &&
          item.model.modelId === CLOUD_AUTO_MODEL_ID &&
          item.model.description
            ? item.model.description
            : undefined;
        const display = {
          key: item.key,
          name: item.model.name,
          avatar: { model: item.model, provider: item.provider },
          badges: showBadges
            ? getModelPickerBadges(item.model, item.isCloudFree)
            : item.isCloudFree
              ? (['free'] as const)
              : undefined,
          ...(autoDescription ? { description: autoDescription } : {}),
        };
        if ('offer' in item) {
          const { offer } = item;
          const labelKey = getCloudModelLockLabelKey(offer);
          const label = labelKey ? t(labelKey) : undefined;
          return {
            ...display,
            disabled:
              !onCloudOffer || offer.reason === 'unavailable' || offer.reason === 'not_entitled',
            tag: { content: <CloudModelLock label={label} />, label },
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
        const planName =
          item.model.providerId === CLOUD_PROVIDER_ID && !item.isCloudFree
            ? cloudPlanNames?.get(item.model.modelId)
            : undefined;
        return {
          ...display,
          selectionId: item.modelId,
          tag: planName
            ? { content: <CloudModelTag label={planName} />, label: planName }
            : undefined,
        };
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
