import { SearchField as HeroSearchField } from 'heroui-native/search-field';
import { useLayoutEffect, useRef } from 'react';
import { Pressable, StyleSheet, type TextInputInstance, View } from 'react-native';

import { cn } from '../../utils';
import { useAutoFocus } from '../input/use-auto-focus';
import { useFieldText } from '../input/use-field-text';
import type { SearchFieldProps } from './search-field.types';

const groupClassNames = {
  default: 'min-h-11 rounded-full border border-border-strong bg-field dark:border-border',
  filled: 'min-h-12 rounded-full bg-card shadow-sm',
  subtle: 'min-h-11 rounded-full border-0 bg-secondary-active shadow-none dark:bg-secondary',
} satisfies Record<NonNullable<SearchFieldProps['variant']>, string>;

export function SearchField({
  accessibilityLabel,
  autoFocus = false,
  clearAccessibilityLabel,
  disabled = false,
  leadingIcon,
  maxLength,
  onBlur,
  onChangeText,
  onClear,
  onFocus,
  onSubmitEditing,
  placeholder,
  style,
  testID,
  trailing,
  value,
  variant = 'default',
}: SearchFieldProps) {
  const [text, changeText] = useFieldText(value, onChangeText);
  const inputRef = useRef<TextInputInstance>(null);
  const lastTextRef = useRef(text);
  const clearedByButtonRef = useRef(false);
  useLayoutEffect(() => {
    lastTextRef.current = text;
  }, [text]);
  const autoFocusProps = useAutoFocus({ autoFocus, disabled, inputRef });

  const handleChange = (nextValue: string) => {
    if (nextValue === '' && clearedByButtonRef.current) {
      clearedByButtonRef.current = false;
      return;
    }
    clearedByButtonRef.current = false;
    const clamped = maxLength !== undefined ? nextValue.slice(0, maxLength) : nextValue;
    lastTextRef.current = clamped;
    changeText(clamped);
  };

  const handleClear = () => {
    if (lastTextRef.current !== '') {
      clearedByButtonRef.current = true;
      lastTextRef.current = '';
      changeText('');
    }
    onClear?.();
  };

  return (
    <HeroSearchField
      isDisabled={disabled}
      onChange={handleChange}
      style={style}
      testID={testID ? `${testID}-root` : undefined}
      value={text}
    >
      <HeroSearchField.Group className={groupClassNames[variant]}>
        <Pressable
          accessible={false}
          className="min-w-0 flex-1 flex-row items-center self-stretch"
          disabled={disabled}
          focusable={false}
          onPress={() => inputRef.current?.focus()}
        >
          {leadingIcon !== undefined ? (
            <HeroSearchField.SearchIcon className="start-3.5">
              {leadingIcon}
            </HeroSearchField.SearchIcon>
          ) : (
            <HeroSearchField.SearchIcon className="start-3.5" />
          )}
          <HeroSearchField.Input
            ref={inputRef}
            accessibilityLabel={accessibilityLabel}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus={autoFocusProps.autoFocus}
            className={cn(
              'min-h-0 border-0 bg-transparent py-0 ps-10 text-(length:--text-base) shadow-none ios:shadow-none ios:focus:outline-transparent android:border-0 android:shadow-none android:[elevation:0] android:focus:border-0',
              trailing !== undefined && 'pe-2',
            )}
            maxLength={maxLength}
            onBlur={onBlur}
            onFocus={onFocus}
            onLayout={autoFocusProps.onLayout}
            onSubmitEditing={onSubmitEditing}
            placeholder={placeholder}
            returnKeyType="search"
            style={styles.input}
            testID={testID}
          />
        </Pressable>
        {trailing !== undefined ? (
          <View className="shrink-0 flex-row items-center gap-1.5 pe-1.5">
            <HeroSearchField.ClearButton
              accessibilityLabel={clearAccessibilityLabel}
              className="relative end-auto shrink-0"
              onPress={handleClear}
              testID={testID ? `${testID}-clear` : undefined}
            />
            <View className="h-4 w-px bg-border" pointerEvents="none" />
            {trailing}
          </View>
        ) : (
          <HeroSearchField.ClearButton
            accessibilityLabel={clearAccessibilityLabel}
            onPress={handleClear}
            testID={testID ? `${testID}-clear` : undefined}
          />
        )}
      </HeroSearchField.Group>
    </HeroSearchField>
  );
}

const styles = StyleSheet.create({
  input: {
    // The group centers the native single-line field at its intrinsic height.
    // textAlignVertical does not center an expanded UITextField on iOS.
    includeFontPadding: false,
    textAlignVertical: 'center',
    verticalAlign: 'middle',
  },
});
