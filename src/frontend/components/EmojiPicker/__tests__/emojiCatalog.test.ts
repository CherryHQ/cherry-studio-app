import { findEmoji, getEmojiSections, loadEmojiCatalog, recentEmojis } from '../utils/emojiCatalog';

const catalog = loadEmojiCatalog('zh-CN');

function matches(query: string) {
  return getEmojiSections(catalog, ['🚀'], query).flatMap(({ items }) =>
    items.map(({ value }) => value),
  );
}

it('groups base emoji in keyboard order and omits standalone modifiers and empty recent sections', () => {
  const sections = getEmojiSections(catalog, [], '');
  expect(sections.map(({ id }) => id)).toEqual([
    'smileys',
    'animals',
    'food',
    'travel',
    'activities',
    'objects',
    'symbols',
    'flags',
  ]);
  expect(findEmoji(catalog, '🏽')).toBeUndefined();
  expect(sections.at(-1)?.items).toContainEqual(expect.objectContaining({ value: '🇨🇳' }));
});

it.each(['火箭', 'huojian', 'huo jian', '  Space ROCKET ', ':rocket:'])(
  'matches local names, pinyin or English aliases once, even for a recent emoji: %s',
  (query) => {
    expect(matches(query).filter((value) => value === '🚀')).toEqual(['🚀']);
  },
);

it.each(['👩🏽‍💻', '🇨🇳', '👨‍👩‍👧‍👦', '1️⃣'])('returns the complete pasted sequence %s', (emoji) => {
  expect(matches(emoji)).toEqual([emoji]);
});

it('normalizes presentation selectors without splitting joined emoji or accepting mixed input', () => {
  expect(matches('❤')).toEqual(['❤️']);
  expect(matches('🦊🚀')).toEqual([]);
  expect(matches('🦊abc')).toEqual([]);
  expect(matches('not-an-emoji-name')).toEqual([]);
  expect(matches('___')).toEqual([]);
});

it('deduplicates recent picks, drops stale values and caps the list at 32', () => {
  const list = recentEmojis(catalog, ['🚀', '❤', 'unknown', '❤️', '🚀'], '❤️');
  expect(list).toEqual(['❤️', '🚀']);
  const [recent] = getEmojiSections(catalog, [...list, '❤', 'bad'], '  ');
  expect(recent.id).toBe('recent');
  expect(recent.items.map((item) => item.value)).toEqual(list);
  const values = getEmojiSections(catalog, [], '')[0]
    .items.slice(0, 40)
    .map((item) => item.value);
  expect(recentEmojis(catalog, values, '🚀')).toEqual(['🚀', ...values.slice(0, 31)]);
});

it('uses the new locale on a language switch and English when there is no localized catalog', () => {
  expect(findEmoji(catalog, '🚀')?.label).toBe('火箭');
  expect(findEmoji(loadEmojiCatalog('el-GR'), '🚀')?.label).toBe('rocket');
  expect(findEmoji(loadEmojiCatalog('ja-JP'), '🚀')?.label).toBe('ロケット');
});
