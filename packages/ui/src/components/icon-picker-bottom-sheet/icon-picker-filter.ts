import type { IconPickerItem, IconPickerSection } from './icon-picker-bottom-sheet.types';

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
