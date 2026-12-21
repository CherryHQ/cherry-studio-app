import CircleXIcon from '@cherrystudio/app-icons/icons/circle-x';
import SearchIcon from '@cherrystudio/app-icons/icons/search';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  View,
} from 'react-native';
import { useCSSVariable } from 'uniwind';

import { Presence } from '../../motion';
import { cn } from '../../utils';
import { useAutoFocus } from '../input/use-auto-focus';
import { useFieldText } from '../input/use-field-text';
import { Surface } from '../surface';
import type { SearchFieldProps, SearchFieldVariant } from './search-field.types';

const groupClassNames: Record<SearchFieldVariant, string> = {
  glass: 'min-h-11 rounded-full',
  surface: 'min-h-11 rounded-full border border-transparent bg-card shadow-xs',
  subtle: 'min-h-11 rounded-full border bg-card shadow-none dark:bg-secondary',
};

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
  variant = 'surface',
}: SearchFieldProps) {
  const [text, changeText] = useFieldText(value, onChangeText);
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  const lastTextRef = useRef(text);
  const clearedByButtonRef = useRef(false);
  useLayoutEffect(() => {
    lastTextRef.current = text;
  }, [text]);
  const autoFocusProps = useAutoFocus({ autoFocus, disabled, inputRef });

  const [selectionTint, selectionHighlight, selectionFallback] = useCSSVariable([
    '--color-muted-foreground',
    '--color-selection-highlight',
    '--color-secondary',
  ]);
  const tint = typeof selectionTint === 'string' ? selectionTint : undefined;
  const selectionColor =
    Platform.OS === 'android'
      ? selectionHighlight
      : Platform.OS === 'ios'
        ? selectionTint
        : selectionFallback;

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

  const clearButton = (
    <Presence variant="fade-scale" visible={text.length > 0}>
      <Pressable
        accessibilityLabel={clearAccessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        className="size-8 shrink-0 items-center justify-center rounded-full active:bg-secondary"
        disabled={disabled}
        hitSlop={6}
        onPress={handleClear}
        testID={testID ? `${testID}-clear` : undefined}
      >
        <CircleXIcon className="size-4 text-muted-foreground" />
      </Pressable>
    </Presence>
  );

  const innerRow = (
    <View
      className={cn(
        'min-h-11 flex-row items-center overflow-hidden px-3.5',
        trailing !== undefined ? 'pr-1.5' : text.length > 0 ? 'pr-2' : 'pr-3.5',
      )}
    >
      <Pressable
        accessible={false}
        className="min-w-0 flex-1 flex-row items-center gap-2.5 self-stretch"
        disabled={disabled}
        focusable={false}
        onPress={() => inputRef.current?.focus()}
      >
        <View className="shrink-0 items-center justify-center" pointerEvents="none">
          {leadingIcon !== undefined ? (
            leadingIcon
          ) : (
            <SearchIcon className="size-4.5 text-muted-foreground" />
          )}
        </View>
        <TextInput
          ref={inputRef}
          accessibilityLabel={accessibilityLabel}
          accessibilityState={{ disabled }}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus={autoFocusProps.autoFocus}
          className="min-h-0 min-w-0 flex-1 border-0 bg-transparent py-0 text-(length:--text-base) text-foreground"
          cursorColor={tint}
          editable={!disabled}
          maxLength={maxLength}
          onBlur={() => {
            setIsFocused(false);
            onBlur?.();
          }}
          onChangeText={handleChange}
          onFocus={() => {
            setIsFocused(true);
            onFocus?.();
          }}
          onLayout={autoFocusProps.onLayout}
          onSubmitEditing={onSubmitEditing}
          placeholder={placeholder}
          placeholderTextColor={tint}
          returnKeyType="search"
          selectionColor={typeof selectionColor === 'string' ? selectionColor : undefined}
          selectionHandleColor={tint}
          style={styles.input}
          testID={testID}
          value={text}
        />
      </Pressable>
      {trailing !== undefined ? (
        <View className="shrink-0 flex-row items-center gap-1.5 pl-1">
          {clearButton}
          <View className="h-4 w-px bg-border" pointerEvents="none" />
          {trailing}
        </View>
      ) : (
        clearButton
      )}
    </View>
  );

  return (
    <View
      className={cn(disabled && 'opacity-40')}
      style={style}
      testID={testID ? `${testID}-root` : undefined}
    >
      {variant === 'glass' ? (
        <View
          className={cn(
            'relative overflow-hidden border',
            groupClassNames.glass,
            isFocused ? 'border-border-strong' : 'border-border/60',
          )}
        >
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Surface interactive shape="pill" style={StyleSheet.absoluteFill} tone="chrome" />
          </View>
          {innerRow}
        </View>
      ) : (
        <View
          className={cn(
            groupClassNames[variant],
            isFocused
              ? 'border-border-strong'
              : variant === 'surface'
                ? 'dark:border-border-subtle'
                : 'border-border dark:border-transparent',
          )}
          collapsable={false}
        >
          {innerRow}
        </View>
      )}
    </View>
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
