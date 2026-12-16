import { useNativeSearchAppearance, useReadingWidthConstrained } from '@cherrystudio/ui/layout';
import { useCommittedCallback } from '@cherrystudio/ui/utils';
import { Stack, useIsPreview } from 'expo-router';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SearchBarCommands } from 'react-native-screens';

import { usePaneChrome } from '@/frontend/appShell/layout';

import type { InlineSearchProps } from './InlineSearch.types';
import { InlineSearchField } from './InlineSearchField';

export function InlineSearch(props: InlineSearchProps) {
  const isReadingWidthConstrained = useReadingWidthConstrained();
  const isInPane = usePaneChrome() !== null;

  // Embedded content and inline panes own their header; native search would create another navigation bar.
  return props.layout === 'embedded' || isReadingWidthConstrained || isInPane ? (
    <InlineSearchField {...props} />
  ) : (
    <NativeInlineSearch {...props} />
  );
}

function clampSearchValue(value: string, maxLength: number | undefined): string {
  return maxLength !== undefined ? value.slice(0, maxLength) : value;
}

/**
 * Sync a non-empty initial value on first native attachment without triggering a render loop
 * (`react-native-screens` reassigns its imperative handle ref on every render).
 */
function createSearchBarSyncRef(
  onAttach: (next: SearchBarCommands | null) => void,
): RefObject<SearchBarCommands | null> {
  let current: SearchBarCommands | null = null;
  const refObject = {} as { current: SearchBarCommands | null };
  Object.defineProperty(refObject, 'current', {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (next: SearchBarCommands | null) => {
      current = next;
      onAttach(next);
    },
  });
  return refObject;
}

function NativeInlineSearch({
  hideNavigationBar = true,
  maxLength,
  onBlur,
  onCancel,
  onChangeText,
  onClear,
  onFocus,
  onSubmit,
  placeholder,
  value,
}: InlineSearchProps) {
  const { t } = useTranslation();
  const isPreview = useIsPreview();
  const appearance = useNativeSearchAppearance();
  const clampedValue = clampSearchValue(value, maxLength);
  const nativeValueRef = useRef<string | undefined>(undefined);

  const syncOnAttach = useCommittedCallback((next: SearchBarCommands | null) => {
    if (!next) return;
    if (nativeValueRef.current === undefined && clampedValue !== '') {
      nativeValueRef.current = clampedValue;
      next.setText(clampedValue);
    }
  });
  const [searchBarRef] = useState(() => createSearchBarSyncRef(syncOnAttach));

  useEffect(() => {
    const searchBar = searchBarRef.current;

    if (!searchBar || nativeValueRef.current === clampedValue) {
      return;
    }

    if (nativeValueRef.current === undefined && clampedValue === '') {
      nativeValueRef.current = '';
      return;
    }

    nativeValueRef.current = clampedValue;
    searchBar.setText(clampedValue);
  }, [clampedValue, searchBarRef]);

  if (isPreview) {
    return null;
  }

  return (
    <Stack.SearchBar
      {...appearance}
      hideNavigationBar={hideNavigationBar}
      onBlur={onBlur ? () => onBlur() : undefined}
      onCancelButtonPress={() => {
        const previousValue = nativeValueRef.current ?? clampedValue;
        nativeValueRef.current = '';
        if (previousValue !== '') {
          onChangeText('');
        }
        onCancel?.();
      }}
      onChangeText={(event) => {
        const rawText = event.nativeEvent.text;
        const nextValue = clampSearchValue(rawText, maxLength);
        const previousValue = nativeValueRef.current ?? clampedValue;

        nativeValueRef.current = nextValue;
        if (rawText !== nextValue) {
          searchBarRef.current?.setText(nextValue);
        }
        if (nextValue === previousValue) {
          return;
        }
        onChangeText(nextValue);
        if (previousValue !== '' && nextValue === '') {
          onClear?.();
        }
      }}
      onFocus={onFocus ? () => onFocus() : undefined}
      onSearchButtonPress={
        onSubmit
          ? (event) => {
              const submitted = clampSearchValue(event.nativeEvent.text ?? clampedValue, maxLength);
              onSubmit(submitted);
            }
          : undefined
      }
      placeholder={placeholder ?? t('navigation.search')}
      ref={searchBarRef}
    />
  );
}
