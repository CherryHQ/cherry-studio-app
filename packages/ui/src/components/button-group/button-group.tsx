import { cloneElement, createContext, use, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import { triggerHaptic } from '../../haptics';
import { pressMotion } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { cn } from '../../utils';
import { useTactilePress } from '../button/use-tactile-press';
import { Spinner, type SpinnerSize } from '../loading/spinner';
import { Surface } from '../surface';
import type {
  ButtonGroupItemProps,
  ButtonGroupProps,
  ButtonGroupSeparatorProps,
  ButtonGroupShape,
  ButtonGroupSize,
} from './button-group.types';

const FILL_IN_TIMING = { ...pressMotion.pressIn, reduceMotion: ReduceMotion.Never } as const;
const FILL_OUT_SPRING = { ...pressMotion.pressOut, reduceMotion: ReduceMotion.Never } as const;

type ButtonGroupContextValue = {
  shape: ButtonGroupShape;
  size: ButtonGroupSize;
};

const ButtonGroupContext = createContext<ButtonGroupContextValue>({
  shape: 'pill',
  size: 'default',
});

const sizeConfig: Record<
  ButtonGroupSize,
  {
    heightClass: string;
    iconClass: string;
    iconOnlyPadding: string;
    labelPadding: string;
    labelText: string;
    separatorHeight: string;
    spinner: SpinnerSize;
  }
> = {
  sm: {
    heightClass: 'h-9 min-w-9',
    iconClass: 'size-4',
    iconOnlyPadding: 'px-2.5',
    labelPadding: 'px-3',
    labelText: 'text-xs',
    separatorHeight: 'h-4',
    spinner: 'sm',
  },
  default: {
    heightClass: 'h-11 min-w-11 android:h-12 android:min-w-12',
    iconClass: 'size-[18px]',
    iconOnlyPadding: 'px-3',
    labelPadding: 'px-3.5',
    labelText: 'text-sm',
    separatorHeight: 'h-5',
    spinner: 'sm',
  },
  lg: {
    heightClass: 'h-12 min-w-12',
    iconClass: 'size-5',
    iconOnlyPadding: 'px-3.5',
    labelPadding: 'px-4',
    labelText: 'text-base',
    separatorHeight: 'h-6',
    spinner: 'default',
  },
};

function ButtonGroupRoot({
  accessibilityLabel,
  children,
  className,
  shape = 'pill',
  size = 'default',
  style,
  testID,
}: ButtonGroupProps) {
  const contextValue = useMemo(() => ({ shape, size }), [shape, size]);

  return (
    <ButtonGroupContext value={contextValue}>
      <Surface
        className={cn(
          'self-start shadow-sm shadow-constant-black/10 dark:shadow-constant-black/40',
          className,
        )}
        shape={shape}
        style={style}
        testID={testID}
        tone="chrome"
      >
        <View
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="toolbar"
          className="flex-row items-center"
        >
          {children}
        </View>
      </Surface>
    </ButtonGroupContext>
  );
}

ButtonGroupRoot.displayName = 'ButtonGroup';

function ButtonGroupItem({
  accessibilityRole = 'button',
  accessibilityState,
  children,
  className,
  destructive = false,
  disabled = false,
  haptic = 'light',
  icon,
  loading = false,
  onPress,
  onPressIn,
  onPressOut,
  ref,
  testID,
  ...props
}: ButtonGroupItemProps) {
  const { shape, size } = use(ButtonGroupContext);
  const reducedMotion = useLiveReducedMotion();
  const isDisabled = disabled || loading;
  const hasPressInteraction = Boolean(onPress || onPressIn || onPressOut);
  const config = sizeConfig[size];

  const {
    animatedStyle: scaleStyle,
    handlePressIn: tactilePressIn,
    handlePressOut: tactilePressOut,
  } = useTactilePress({
    disabled: isDisabled || !hasPressInteraction,
    scaleTo: pressMotion.subtleScale,
  });

  const highlightOpacity = useSharedValue(0);
  const highlightStyle = useAnimatedStyle(() => ({
    opacity: highlightOpacity.get(),
  }));

  const toneClass = destructive ? 'text-destructive' : 'text-foreground';
  const { color: resolvedToneColor } = useResolveClassNames(toneClass);
  const spinnerColor = typeof resolvedToneColor === 'string' ? resolvedToneColor : undefined;
  const isIconOnly =
    icon !== undefined && (children === null || children === undefined || children === false);

  const iconElement = icon
    ? cloneElement(icon, {
        className: cn(config.iconClass, toneClass, icon.props.className),
      })
    : null;

  const handlePressIn = (event: GestureResponderEvent) => {
    if (!isDisabled && hasPressInteraction) {
      tactilePressIn();
      if (reducedMotion) {
        highlightOpacity.set(1);
      } else {
        highlightOpacity.set(withTiming(1, FILL_IN_TIMING));
      }
    }
    onPressIn?.(event);
  };

  const handlePressOut = (event: GestureResponderEvent) => {
    tactilePressOut();
    if (reducedMotion) {
      highlightOpacity.set(0);
    } else {
      highlightOpacity.set(withSpring(0, FILL_OUT_SPRING));
    }
    onPressOut?.(event);
  };

  const handlePress = (event: GestureResponderEvent) => {
    if (isDisabled) return;
    if (haptic) triggerHaptic(haptic);
    onPress?.(event);
  };

  const innerRadiusClass = shape === 'pill' ? 'rounded-full' : 'rounded-xl border-continuous';

  return (
    <Pressable
      {...props}
      accessibilityRole={accessibilityRole}
      accessibilityState={{
        ...accessibilityState,
        busy: loading || accessibilityState?.busy || false,
        disabled: isDisabled || undefined,
      }}
      className={cn(
        'items-center justify-center',
        config.heightClass,
        isDisabled && 'opacity-40',
        className,
      )}
      disabled={isDisabled}
      onPress={onPress ? handlePress : undefined}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      ref={ref}
      testID={testID}
    >
      <Animated.View
        className={cn(
          'relative h-full flex-row items-center justify-center gap-1.5 overflow-hidden',
          innerRadiusClass,
          isIconOnly ? config.iconOnlyPadding : config.labelPadding,
        )}
        pointerEvents="none"
        style={scaleStyle}
      >
        <Animated.View
          className={cn(
            'bg-secondary-active',
            innerRadiusClass,
            destructive && 'bg-destructive/12',
          )}
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, highlightStyle]}
        />
        {loading ? (
          <Spinner color={spinnerColor} size={config.spinner} />
        ) : (
          <>
            {iconElement}
            {typeof children === 'string' || typeof children === 'number' ? (
              <Text className={cn('font-medium', config.labelText, toneClass)} numberOfLines={1}>
                {children}
              </Text>
            ) : (
              children
            )}
          </>
        )}
      </Animated.View>
    </Pressable>
  );
}

ButtonGroupItem.displayName = 'ButtonGroup.Item';

function ButtonGroupSeparator({ className, testID }: ButtonGroupSeparatorProps) {
  const { size } = use(ButtonGroupContext);
  const config = sizeConfig[size];

  return (
    <View
      accessibilityElementsHidden
      className={cn('w-px bg-border-subtle', config.separatorHeight, className)}
      importantForAccessibility="no"
      pointerEvents="none"
      testID={testID}
    />
  );
}

ButtonGroupSeparator.displayName = 'ButtonGroup.Separator';

export const ButtonGroup = Object.assign(ButtonGroupRoot, {
  Item: ButtonGroupItem,
  Separator: ButtonGroupSeparator,
});
