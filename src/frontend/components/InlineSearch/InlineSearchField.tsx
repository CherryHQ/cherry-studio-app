import { SearchField, Picker } from '@cherrystudio/ui/components';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import type { InlineSearchProps } from './InlineSearch.types';

/** The content-owned search row, bounded by the same frame as its results. */
export function InlineSearchField({
  layout = 'screen',
  onChangeText,
  placeholder,
  value,
}: InlineSearchProps) {
  const { t } = useTranslation();
  const clear = useCallback(() => onChangeText(''), [onChangeText]);

  return (
    <Picker.Search placement={layout}>
      <SearchField
        accessibilityLabel={t('navigation.search')}
        clearAccessibilityLabel={t('common.clear')}
        onChangeText={onChangeText}
        onClear={clear}
        placeholder={placeholder ?? t('navigation.search')}
        value={value}
      />
    </Picker.Search>
  );
}
