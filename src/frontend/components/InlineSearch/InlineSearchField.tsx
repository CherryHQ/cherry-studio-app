import type { InlineSearchProps } from './InlineSearch.types';
import { SearchRow } from './SearchRow';

/** The content-owned search row, bounded by the same frame as its results. */
export function InlineSearchField({
  layout = 'screen',
  leadingIcon,
  maxLength,
  onChangeText,
  onClear,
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
      onChangeText={onChangeText}
      onClear={onClear}
      onSubmit={onSubmit}
      placeholder={placeholder}
      placement={layout}
      testID={testID}
      trailing={trailing}
      value={value}
    />
  );
}
