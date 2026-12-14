import EyeIcon from '@cherrystudio/app-icons/icons/eye';
import EyeOffIcon from '@cherrystudio/app-icons/icons/eye-off';
import { useIsOnSurface } from 'heroui-native/hooks';
import { Input as HeroInput } from 'heroui-native/input';
import { useCallback, useRef, useState } from 'react';
import {
  Platform,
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
import { cn } from '../../utils';
import { Button } from '../button';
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
  reduceMotion: ReduceMotion.System,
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
  onChangeText,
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
    onChangeText: changeText,
    onLayout: autoFocusProps.onLayout,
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
        ref={handleInputRef}
        className={className}
        placeholderTextColor={inputProps.placeholderTextColor ?? tint}
      />
    );
  }
  const inputClassName = cn(
    multiline
      ? 'min-h-10 rounded-lg border border-border py-2 text-base shadow-none ios:shadow-none ios:focus:outline-transparent android:border-border android:shadow-none android:[elevation:0] android:focus:border-border'
      : 'min-h-10 rounded-lg border border-border py-0 text-(length:--text-base) shadow-none ios:shadow-none ios:focus:outline-transparent android:border-border android:shadow-none android:[elevation:0] android:focus:border-border',
    invalid &&
      'border-error ios:outline-error ios:focus:outline-error android:border-error android:focus:border-error',
    className,
  );

  return (
    <HeroInput
      {...nativeProps}
      ref={handleInputRef}
      className={inputClassName}
      isDisabled={isDisabled}
      isInvalid={invalid}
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
  const isOnSurface = useIsOnSurface();
  const textField = useTextFieldState();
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
    visibilityProgress.set(withTiming(nextVisibility ? 1 : 0, visibilityIconMotion));
    setIsVisible(nextVisibility);
  };

  return (
    <View
      className={cn(
        // Same height as a plain `Input`: the two sit in adjacent fields of the
        // same form (a provider's name, its Base URL, then its API key), so a
        // password field that stands taller reads as a different kind of control.
        'min-h-10 flex-row items-stretch overflow-hidden rounded-lg border border-border shadow-none',
        isOnSurface ? 'bg-default' : 'bg-field',
        isDisabled && 'opacity-disabled',
        isInvalid && 'border-error',
      )}
      style={[styles.root, style]}
    >
      <View className="min-w-0 flex-1 overflow-hidden">
        <NativeInput
          ref={handleInputRef}
          {...restInputProps}
          autoCapitalize="none"
          autoCorrect={false}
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
        <Button
          accessibilityLabel={
            isVisible ? visibilityAccessibilityLabels.hide : visibilityAccessibilityLabels.show
          }
          disabled={isDisabled}
          hitSlop={6}
          icon={<VisibilityIcon progress={visibilityProgress} />}
          onPress={handleVisibilityToggle}
          size="sm"
          testID={testID ? `${testID}-visibility-toggle` : undefined}
          variant="ghost"
        />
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
      <View
        className="min-h-10 flex-row items-center gap-2 rounded-lg bg-secondary px-3 py-2"
        style={styles.root}
      >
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
    backgroundColor: 'transparent',
    borderRadius: 0,
    borderWidth: 0,
    flex: 1,
    // Two less than the frame's own minimum: the frame draws the border, and
    // React Native counts it inside the height.
    minHeight: 38,
    minWidth: 0,
    opacity: 1,
    outlineWidth: 0,
    paddingRight: 0,
  },
  root: {
    borderCurve: 'continuous',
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
