import type { IconPickerItem, IconPickerSection } from './icon-picker-bottom-sheet.types';

export const DEFAULT_ICON_PICKER_COLUMNS = 5;
const MIN_ICON_PICKER_COLUMNS = 3;
const DEFAULT_TILE_MIN_WIDTH = 64;
const DEFAULT_COLUMN_GAP = 8;

export type IconPickerGridRowItem<TValue extends string = string> =
  | { id: string; kind: 'header'; title: string }
  | { id: string; items: readonly IconPickerItem<TValue>[]; kind: 'row' };

export function normalizeIconPickerSections<TValue extends string>(
  items?: readonly IconPickerItem<TValue>[],
  sections?: readonly IconPickerSection<TValue>[],
): readonly IconPickerSection<TValue>[] {
  if (sections && sections.length > 0) {
    return sections.filter((section) => section.items.length > 0);
  }
  if (items && items.length > 0) {
    return [{ id: 'default', items }];
  }
  return [];
}

function tokenizeQuery(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesIconItem<TValue extends string>(
  item: IconPickerItem<TValue>,
  tokens: readonly string[],
): boolean {
  if (tokens.length === 0) return true;
  const haystacks = [item.label, item.value, ...(item.keywords ?? [])]
    .filter((entry): entry is string => Boolean(entry))
    .map((entry) => entry.toLowerCase());

  return tokens.every((token) => haystacks.some((text) => text.includes(token)));
}

export function filterIconPickerSections<TValue extends string>(
  sections: readonly IconPickerSection<TValue>[],
  query: string,
): readonly IconPickerSection<TValue>[] {
  const tokens = tokenizeQuery(query);
  if (tokens.length === 0) return sections;

  const filtered: IconPickerSection<TValue>[] = [];
  for (const section of sections) {
    const items = section.items.filter((item) => matchesIconItem(item, tokens));
    if (items.length > 0) {
      filtered.push({ ...section, items });
    }
  }
  return filtered;
}

export function resolveIconPickerColumns(
  containerWidth: number,
  tileMinWidth = DEFAULT_TILE_MIN_WIDTH,
  gap = DEFAULT_COLUMN_GAP,
): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return DEFAULT_ICON_PICKER_COLUMNS;
  }
  const computed = Math.floor((containerWidth + gap) / (tileMinWidth + gap));
  return Math.max(MIN_ICON_PICKER_COLUMNS, computed);
}

export function buildIconPickerGridRows<TValue extends string>(
  sections: readonly IconPickerSection<TValue>[],
  columns: number,
): readonly IconPickerGridRowItem<TValue>[] {
  const safeColumns = Math.max(1, Math.floor(columns));
  const rows: IconPickerGridRowItem<TValue>[] = [];

  for (const section of sections) {
    if (section.title) {
      rows.push({
        id: `header:${section.id}`,
        kind: 'header',
        title: section.title,
      });
    }

    for (let index = 0; index < section.items.length; index += safeColumns) {
      const slice = section.items.slice(index, index + safeColumns);
      rows.push({
        id: `row:${section.id}:${index}`,
        items: slice,
        kind: 'row',
      });
    }
  }

  return rows;
}
