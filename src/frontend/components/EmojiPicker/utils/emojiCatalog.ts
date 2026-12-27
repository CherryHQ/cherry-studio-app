import type { EmojiCategory, EmojiGridItem } from '@cherrystudio/ui/components';

import type { AppLanguage } from '@/shared/utils/languages';

type EmojiRecord = {
  emoji: string;
  annotation: string;
  tags?: string[];
  shortcodes?: string[];
  skins?: { emoji: string }[];
  group: number;
};

type Category = Exclude<EmojiCategory, 'recent'>;
type CatalogItem = EmojiGridItem & { category: Category };
type CatalogEntry = CatalogItem & { keywords: string };
type EmojiCatalog = {
  groups: ReadonlyMap<Category, readonly CatalogEntry[]>;
  byEmoji: ReadonlyMap<string, CatalogItem>;
};

const MAX_RECENT_EMOJIS = 32;

// Static paths keep the catalogs offline. Only the open picker's language and
// English search aliases are read. CLDR data for el, ro and tr is absent here.
const loadEnglish = (): readonly EmojiRecord[] =>
  require('emoji-picker-element-data/en/cldr/data.json');
const loaders: Record<AppLanguage, () => readonly EmojiRecord[]> = {
  'de-DE': () => require('emoji-picker-element-data/de/cldr/data.json'),
  'el-GR': loadEnglish,
  'en-US': loadEnglish,
  'es-ES': () => require('emoji-picker-element-data/es/cldr/data.json'),
  'fr-FR': () => require('emoji-picker-element-data/fr/cldr/data.json'),
  'it-IT': () => require('emoji-picker-element-data/it/cldr/data.json'),
  'ja-JP': () => require('emoji-picker-element-data/ja/cldr/data.json'),
  'pt-PT': () => require('emoji-picker-element-data/pt/cldr/data.json'),
  'ro-RO': loadEnglish,
  'ru-RU': () => require('emoji-picker-element-data/ru/cldr/data.json'),
  'tr-TR': loadEnglish,
  'vi-VN': () => require('emoji-picker-element-data/vi/cldr/data.json'),
  'zh-CN': () => require('emoji-picker-element-data/zh/cldr/data.json'),
  'zh-TW': () => require('emoji-picker-element-data/zh-hant/cldr/data.json'),
};

// Match Desktop's grouping. Group 2 contains standalone skin tones and hair components.
const GROUPS: Partial<Record<number, Category>> = {
  0: 'smileys',
  1: 'smileys',
  3: 'animals',
  4: 'food',
  5: 'travel',
  6: 'activities',
  7: 'objects',
  8: 'symbols',
  9: 'flags',
};

function emojiKey(value: string) {
  // Keyboards may omit the emoji presentation selector. Keep joiners, tones and flag tags.
  return value.replaceAll('\ufe0f', '');
}

export function findEmoji(catalog: EmojiCatalog, value: string) {
  return catalog.byEmoji.get(emojiKey(value));
}

function searchTerms(record: EmojiRecord) {
  const shortcodes = record.shortcodes ?? [];
  return [
    record.annotation,
    ...(record.tags ?? []),
    ...shortcodes,
    ...shortcodes.map((code) => code.replaceAll(/[_-]/g, '')),
  ].join(' ');
}

// Reopening the sheet should reuse the search index. Keep just the most recent language.
let lastCatalog: { locale: AppLanguage; catalog: EmojiCatalog } | undefined;

export function loadEmojiCatalog(locale: AppLanguage): EmojiCatalog {
  if (lastCatalog?.locale === locale) return lastCatalog.catalog;
  const english = loadEnglish();
  const localized = loaders[locale]();
  const translations =
    localized === english ? undefined : new Map(localized.map((record) => [record.emoji, record]));
  const groups = new Map<Category, CatalogEntry[]>();
  const byEmoji = new Map<string, CatalogItem>();

  for (const record of english) {
    const category = GROUPS[record.group];
    if (!category) continue;
    const local = translations?.get(record.emoji) ?? record;
    const entry = {
      category,
      value: record.emoji,
      label: local.annotation,
      keywords: (local === record
        ? searchTerms(record)
        : searchTerms(local) + ' ' + searchTerms(record)
      ).toLowerCase(),
    };
    const group = groups.get(category);
    if (group) group.push(entry);
    else groups.set(category, [entry]);
    byEmoji.set(emojiKey(entry.value), entry);
    for (const skin of record.skins ?? []) {
      byEmoji.set(emojiKey(skin.emoji), { category, value: skin.emoji, label: local.annotation });
    }
  }
  const catalog = { groups, byEmoji };
  lastCatalog = { locale, catalog };
  return catalog;
}

function recentItems(catalog: EmojiCatalog, values: readonly string[]) {
  const items = new Set<CatalogItem>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const item = findEmoji(catalog, value);
    if (item) items.add(item);
    if (items.size === MAX_RECENT_EMOJIS) break;
  }
  return [...items];
}

export function recentEmojis(catalog: EmojiCatalog, previous: readonly string[], value: string) {
  return recentItems(catalog, [value, ...(Array.isArray(previous) ? previous : [])]).map(
    (item) => item.value,
  );
}

export function getEmojiSections(catalog: EmojiCatalog, recent: readonly string[], query: string) {
  const text = query.trim();
  const sections: { id: EmojiCategory; items: readonly EmojiGridItem[] }[] = [];
  if (!text) {
    const items = recentItems(catalog, Array.isArray(recent) ? recent : []);
    if (items.length) sections.push({ id: 'recent', items });
  } else {
    const exact = findEmoji(catalog, text);
    if (exact) return [{ id: exact.category, items: [exact] }];
  }
  const terms = text
    .toLowerCase()
    .split(/[\s:_-]+/)
    .filter(Boolean);
  if (text && !terms.length) return [];
  for (const [id, group] of catalog.groups) {
    const items = text
      ? group.filter((item) => terms.every((term) => item.keywords.includes(term)))
      : group;
    if (items.length) sections.push({ id, items });
  }
  return sections;
}
