import { EmojiGrid, type EmojiCategory } from '@cherrystudio/ui/components';
import { useMemo, useState } from 'react';

import { usePersistCache } from '@/frontend/data/hooks';
import { type TextKey, useI18n } from '@/frontend/i18n';

import { findEmoji, getEmojiSections, loadEmojiCatalog, recentEmojis } from './utils/emojiCatalog';

const CATEGORY_LABELS = {
  recent: 'emojiPicker.recent',
  smileys: 'emojiPicker.smileys',
  animals: 'emojiPicker.animals',
  food: 'emojiPicker.food',
  travel: 'emojiPicker.travel',
  activities: 'emojiPicker.activities',
  objects: 'emojiPicker.objects',
  symbols: 'emojiPicker.symbols',
  flags: 'emojiPicker.flags',
} satisfies Record<EmojiCategory, TextKey>;

export type EmojiPickerProps = {
  value?: string | null;
  onSelect: (emoji: string) => void;
  testID?: string;
};

/** Embedded single selection. The host owns presentation, dismissal and what selection means. */
export function EmojiPicker({ value, onSelect, testID = 'emoji-picker' }: EmojiPickerProps) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState('');
  const [history, setHistory] = usePersistCache('ui.emoji.recently_used');
  // Keep the grid under the user's finger stable while the host dismisses the picker.
  const [recent] = useState(history);
  const catalog = useMemo(() => loadEmojiCatalog(locale), [locale]);
  const sections = useMemo(
    () =>
      getEmojiSections(catalog, recent, query).map(({ id, items }) => ({
        id,
        items,
        title: t(CATEGORY_LABELS[id]),
      })),
    [catalog, query, recent, t],
  );

  return (
    <EmojiGrid
      clearLabel={t('common.clear')}
      emptyTitle={t('emojiPicker.empty')}
      onChangeQuery={setQuery}
      onSelect={(emoji) => {
        const item = findEmoji(catalog, emoji);
        if (!item) return;
        setHistory((previous) => recentEmojis(catalog, previous, item.value));
        onSelect(item.value);
      }}
      query={query}
      searchLabel={t('emojiPicker.search')}
      sections={sections}
      selectedValue={value ? findEmoji(catalog, value)?.value : undefined}
      testID={testID}
    />
  );
}
