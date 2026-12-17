import EyeIcon from '@cherrystudio/app-icons/icons/eye';
import EyeOffIcon from '@cherrystudio/app-icons/icons/eye-off';
import { useCallback, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  type TextInputProps,
  useWindowDimensions,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from 'react-native';
import Animated, {
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useCSSVariable } from 'uniwind';

import { duration, easing } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { cn } from '../../utils';
import { useIsInLockedGroup, useLocked } from '../locked/locked-context';
import { LockedMark } from '../locked/locked-mark';
import { LockedTrigger } from '../locked/locked-trigger';
import { useTextFieldState } from '../text-field/text-field-context';
import type { InputPasswordProps, InputProps, InputTextProps } from './input.types';
import { useAutoFocus } from './use-auto-focus';
import { useFieldText } from './use-field-text';

const multilineVisibleLines = 4;
const multilineVerticalPadding = 16;
const fallbackBaseLineHeight = 24;
const blurredSelection = { end: 0, start: 0 } as const;
const visibilityIconMotion = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;

type NativeInputProps = InputTextProps & {
  secureTextEntry?: boolean;
};

function resolveCSSNumber(value: number | string | undefined, fallback: number): number {
  if (typeof value === 'number') {
    return value;
  }

  const parsedValue = typeof value === 'string' ? Number.parseFloat(value) : Number.NaN;
  return Number.isFinite(parsedValue) ? parsedValue : fallback;
}

function NativeInput({
  allowFontScaling = true,
  autoCapitalize = 'sentences',
  autoCorrect = true,
  autoFocus = false,
  className,
  disabled,
  editable,
  invalid,
  locked: _locked,
  multiline = false,
  multilineMode = 'fixed',
  maxFontSizeMultiplier,
  onBlur,
  onChangeText,
  onFocus,
  onLayout,
  readOnly,
  ref,
  scrollEnabled,
  secureTextEntry = false,
  style,
  textAlignVertical,
  type: _type,
  value,
  variant = 'outline',
  ...inputProps
}: NativeInputProps) {
  const [text, changeText] = useFieldText(value, onChangeText);
  const textField = useTextFieldState();
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  const handleInputRef = useCallback(
    (node: TextInputInstance | null) => {
      inputRef.current = node;

      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );
  const isDisabled = disabled ?? textField?.disabled ?? false;
  const isInvalid = invalid ?? textField?.invalid ?? false;
  const canEdit = !isDisabled && editable !== false && readOnly !== true;
  const autoFocusProps = useAutoFocus({
    autoFocus,
    disabled: !canEdit,
    inputRef,
    onLayout,
  });
  const [selectionTint, selectionHighlight, selectionFallback] = useCSSVariable([
    '--color-muted-foreground',
    '--color-selection-highlight',
    '--color-secondary',
  ]);
  const selectionColor =
    Platform.OS === 'android'
      ? selectionHighlight
      : Platform.OS === 'ios'
        ? selectionTint
        : selectionFallback;
  const baseLineHeight = resolveCSSNumber(
    useCSSVariable('--ui-text-base--line-height'),
    fallbackBaseLineHeight,
  );
  const { fontScale } = useWindowDimensions();
  const cappedFontScale =
    maxFontSizeMultiplier && maxFontSizeMultiplier >= 1
      ? Math.min(fontScale, maxFontSizeMultiplier)
      : fontScale;
  const effectiveFontScale = allowFontScaling ? cappedFontScale : 1;
  const multilineHeight = Math.ceil(
    baseLineHeight * effectiveFontScale * multilineVisibleLines + multilineVerticalPadding,
  );
  const tint = typeof selectionTint === 'string' ? selectionTint : undefined;
  const handleFocus: NonNullable<TextInputProps['onFocus']> = (event) => {
    setIsFocused(true);
    onFocus?.(event);
  };
  const handleBlur: NonNullable<TextInputProps['onBlur']> = (event) => {
    setIsFocused(false);
    onBlur?.(event);
  };
  const nativeProps: TextInputProps = {
    allowFontScaling,
    autoCapitalize,
    autoCorrect,
    autoFocus: canEdit && autoFocusProps.autoFocus,
    ...inputProps,
    cursorColor: tint,
    selectionColor: typeof selectionColor === 'string' ? selectionColor : undefined,
    selectionHandleColor: tint,
    editable: canEdit,
    maxFontSizeMultiplier,
    multiline,
    onBlur: handleBlur,
    onChangeText: changeText,
    onFocus: handleFocus,
    onLayout: autoFocusProps.onLayout,
    placeholderTextColor: inputProps.placeholderTextColor ?? tint,
    scrollEnabled: scrollEnabled ?? (multiline ? multilineMode !== 'autoGrow' : undefined),
    secureTextEntry,
    style: multiline && multilineMode === 'fixed' ? [{ height: multilineHeight }, style] : style,
    textAlignVertical:
      textAlignVertical ?? (multiline && multilineMode !== 'fixed' ? 'top' : undefined),
    value: text,
  };

  if (variant === 'bare') {
    return (
      <TextInput
        {...nativeProps}
        accessibilityState={{ ...inputProps.accessibilityState, disabled: isDisabled }}
        className={className}
        ref={handleInputRef}
      />
    );
  }

  const inputClassName = cn(
    'min-h-11 rounded-xl border-continuous border bg-card px-3.5 text-(length:--text-base) text-foreground',
    multiline ? 'py-2.5' : 'py-0',
    isInvalid ? 'border-error' : isFocused ? 'border-border-strong' : 'border-border',
    isDisabled && 'opacity-40',
    className,
  );

  return (
    <TextInput
      {...nativeProps}
      ref={handleInputRef}
      accessibilityState={{ ...inputProps.accessibilityState, disabled: isDisabled }}
      className={inputClassName}
    />
  );
}

function VisibilityIcon({
  className,
  progress,
}: {
  className?: string;
  progress: SharedValue<number>;
}) {
  const hiddenStyle = useAnimatedStyle(() => ({
    opacity: 1 - progress.get(),
  }));
  const visibleStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
  }));

  return (
    <View className={className} style={styles.visibilityIcon}>
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={[styles.visibilityIconLayer, hiddenStyle]}
      >
        <EyeOffIcon className={className} />
      </Animated.View>
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={[styles.visibilityIconLayer, visibleStyle]}
      >
        <EyeIcon className={className} />
      </Animated.View>
    </View>
  );
}

function PasswordInput({
  blurOnVisibilityToggle = false,
  disabled,
  invalid,
  locked: _locked,
  ref,
  style,
  testID,
  type: _type,
  visibilityAccessibilityLabels,
  ...inputProps
}: InputPasswordProps) {
  const textField = useTextFieldState();
  const reducedMotion = useLiveReducedMotion();
  const inputRef = useRef<TextInputInstance>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [isVisible, setIsVisible] = useState(false);
  const visibilityProgress = useSharedValue(0);
  const isDisabled = disabled ?? textField?.disabled ?? false;
  const isInvalid = invalid ?? textField?.invalid ?? false;
  const { onBlur, onFocus, ...restInputProps } = inputProps;
  const handleInputRef = useCallback(
    (node: TextInputInstance | null) => {
      inputRef.current = node;

      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );

  const handleBlur: NonNullable<TextInputProps['onBlur']> = (event) => {
    setIsFocused(false);
    onBlur?.(event);
  };

  const handleFocus: NonNullable<TextInputProps['onFocus']> = (event) => {
    setIsFocused(true);
    onFocus?.(event);
  };

  const handleVisibilityToggle = () => {
    if (blurOnVisibilityToggle) {
      inputRef.current?.blur();
    }

    const nextVisibility = !isVisible;
    const target = nextVisibility ? 1 : 0;
    visibilityProgress.set(reducedMotion ? target : withTiming(target, visibilityIconMotion));
    setIsVisible(nextVisibility);
  };

  return (
    <View
      className={cn(
        // Same height as a plain `Input`: the two sit in adjacent fields of the
        // same form (a provider's name, its Base URL, then its API key), so a
        // password field that stands taller reads as a different kind of control.
        'min-h-11 flex-row items-stretch overflow-hidden rounded-xl border-continuous border bg-card',
        isInvalid ? 'border-error' : isFocused ? 'border-border-strong' : 'border-border',
        isDisabled && 'opacity-40',
      )}
      style={style}
    >
      <View className="min-w-0 flex-1 overflow-hidden">
        <NativeInput
          ref={handleInputRef}
          {...restInputProps}
          autoCapitalize="none"
          autoCorrect={false}
          className="min-h-0 border-0 bg-transparent px-3.5 pr-0 opacity-100"
          disabled={isDisabled}
          invalid={isInvalid}
          multiline={false}
          onBlur={handleBlur}
          onFocus={handleFocus}
          secureTextEntry={!isVisible}
          selection={isFocused ? undefined : blurredSelection}
          style={styles.input}
          testID={testID}
        />
      </View>
      <View className="w-11 shrink-0 items-center justify-center">
        <Pressable
          accessibilityLabel={
            isVisible ? visibilityAccessibilityLabels.hide : visibilityAccessibilityLabels.show
          }
          accessibilityRole="button"
          accessibilityState={{ disabled: isDisabled }}
          className="size-9 items-center justify-center rounded-full active:bg-secondary"
          disabled={isDisabled}
          hitSlop={6}
          onPress={handleVisibilityToggle}
          testID={testID ? `${testID}-visibility-toggle` : undefined}
        >
          <VisibilityIcon className="size-4 text-muted-foreground" progress={visibilityProgress} />
        </Pressable>
      </View>
    </View>
  );
}

export function Input(props: InputProps) {
  if (useLocked(props.locked)) return <LockedInput {...props} />;
  return props.type === 'password' ? <PasswordInput {...props} /> : <NativeInput {...props} />;
}

/**
 * A value someone else owns: a borderless filled field that cannot take focus, with the owner's
 * mark at its end. A password never shows its characters; the placeholder names what is withheld.
 */
function LockedInput(props: InputProps) {
  const { accessibilityLabel, placeholder, testID, value } = props;
  const multiline = props.type === 'password' ? false : props.multiline;
  const shown = props.type === 'password' ? '' : value;
  // Inside a locked group the group's header already names the owner.
  const inGroup = useIsInLockedGroup();
  return (
    <LockedTrigger accessibilityLabel={accessibilityLabel} testID={testID}>
      <View className="min-h-11 flex-row items-center gap-2 rounded-xl border-continuous bg-secondary px-3.5 py-2.5">
        <Text
          className={cn(
            'min-w-0 flex-1 text-base',
            shown ? 'text-foreground' : 'text-muted-foreground',
          )}
          numberOfLines={multiline ? undefined : 1}
        >
          {shown || placeholder}
        </Text>
        {inGroup ? null : <LockedMark />}
      </View>
    </LockedTrigger>
  );
}

const styles = StyleSheet.create({
  input: {
    borderRadius: 0,
    borderWidth: 0,
    flex: 1,
    minWidth: 0,
  },
  visibilityIcon: {
    position: 'relative',
  },
  visibilityIconLayer: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
});
