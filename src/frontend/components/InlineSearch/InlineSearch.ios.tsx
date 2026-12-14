import { useReadingWidthConstrained, useNativeSearchAppearance } from '@cherrystudio/ui/layout';
import { Stack } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { SearchBarCommands } from 'react-native-screens';

import type { InlineSearchProps } from './InlineSearch.types';
import { InlineSearchField } from './InlineSearchField';

export function InlineSearch(props: InlineSearchProps) {
  const isReadingWidthConstrained = useReadingWidthConstrained();

  // Embedded content owns its header; native search would create another navigation bar.
  return props.layout === 'embedded' || isReadingWidthConstrained ? (
    <InlineSearchField {...props} />
  ) : (
    <NativeInlineSearch {...props} />
  );
}

function NativeInlineSearch({ onChangeText, placeholder, value }: InlineSearchProps) {
  const { t } = useTranslation();
  const appearance = useNativeSearchAppearance();
  const searchBarRef = useRef<SearchBarCommands | null>(null);
  const nativeValueRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const searchBar = searchBarRef.current;

    if (!searchBar || nativeValueRef.current === value) {
      return;
    }

    nativeValueRef.current = value;
    searchBar.setText(value);
  }, [value]);

  return (
    <Stack.SearchBar
      {...appearance}
      onCancelButtonPress={() => {
        nativeValueRef.current = '';
        onChangeText('');
      }}
      onChangeText={(event) => {
        const nextValue = event.nativeEvent.text;

        nativeValueRef.current = nextValue;
        onChangeText(nextValue);
      }}
      placeholder={placeholder ?? t('navigation.search')}
      ref={searchBarRef}
    />
  );
}
