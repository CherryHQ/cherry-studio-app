import type { InlineSearchProps } from '../InlineSearch.types';
import { SearchRow } from '../SearchRow';

/** The content-owned search row, bounded by the same frame as its results. */
export function InlineSearchField({
  layout = 'screen',
  leadingIcon,
  maxLength,
  onBlur,
  onChangeText,
  onClear,
  onFocus,
  onSubmit,
  placeholder,
  testID,
  trailing,
  value,
}: InlineSearchProps) {
  return (
    <SearchRow
      leadingIcon={leadingIcon}
      maxLength={maxLength}
      onBlur={onBlur}
      onChangeText={onChangeText}
      onClear={onClear}
      onFocus={onFocus}
      onSubmit={onSubmit}
      placeholder={placeholder}
      placement={layout}
      testID={testID}
      trailing={trailing}
      value={value}
    />
  );
}
