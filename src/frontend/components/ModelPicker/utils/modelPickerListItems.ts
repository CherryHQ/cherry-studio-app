import type { ComponentProps, ReactNode } from 'react';

import type { ModelAvatar } from '@/frontend/components/Avatar';

import type { ModelPickerCapabilityFilter } from './modelPickerBadges';

export type ModelPickerOption = {
  key: string;
  /** Rows with only an action, such as opening account setup, have no selection ID. */
  selectionId?: string;
  name: string;
  description?: string;
  avatar?: Pick<ComponentProps<typeof ModelAvatar>, 'model' | 'provider' | 'builtinOnly'>;
  badges?: readonly ModelPickerCapabilityFilter[];
  disabled?: boolean;
  trailing?: { content: ReactNode; label?: string };
};

export type ModelPickerListGroup = {
  excludeFromFastScroll?: boolean;
  key: string;
  title: string;
  provider: { id: string; name: string; presetProviderId?: string; builtinOnly?: boolean };
  content?: ReactNode;
  items: readonly ModelPickerOption[];
};

export type ModelPickerListItem =
  | (Omit<ModelPickerListGroup, 'items'> & { type: 'groupHeader'; isFirstGroup: boolean })
  | (ModelPickerOption & { type: 'model' });

export function buildModelPickerListItems(
  groups: readonly ModelPickerListGroup[],
  {
    leading = [],
    limit = Infinity,
  }: { leading?: readonly ModelPickerOption[]; limit?: number } = {},
): ModelPickerListItem[] {
  const listItems = leading.slice(0, limit).map<ModelPickerListItem>((item) => ({
    ...item,
    type: 'model',
  }));

  for (const { items, key, ...header } of groups) {
    const remaining = limit - listItems.length;
    if (remaining <= 0 || (remaining === 1 && items.length > 0)) break;

    listItems.push({
      ...header,
      type: 'groupHeader',
      key: `header:${key}`,
      isFirstGroup: listItems.length === 0,
    });

    for (const item of items) {
      if (listItems.length >= limit) break;
      listItems.push({ ...item, type: 'model' });
    }
  }

  return listItems;
}
