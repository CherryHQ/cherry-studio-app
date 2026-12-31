import { useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { createAnimatedComponent, useAnimatedStyle } from 'react-native-reanimated';

import { pressMotion } from '../../motion/tokens';
import { cn } from '../../utils/cn';
import { useTactilePressScale } from '../button/use-tactile-press';

type ChipChildren = {
  children: ReactNode;
};

export type ChipLabelProps = ComponentPropsWithRef<typeof Text> & {
  className?: string;
};

export type ChipSelectableProps = Omit<
  ComponentPropsWithRef<typeof Pressable>,
  'children' | 'disabled' | 'onPress'
> &
  ChipChildren & {
    className?: string;
    disabled?: boolean;
    onSelectedChange: (selected: boolean) => void;
    selected: boolean;
    targetSize?: 'default' | 'comfortable';
  };

const chipBaseClassName =
  'min-w-0 flex-row self-start items-center overflow-hidden rounded-full border border-transparent bg-secondary px-3.5 py-1.5';
const chipSelectedClassName = 'border-border-selected bg-secondary-active';
const AnimatedChipPressable = createAnimatedComponent(Pressable);

function ChipLabel({ className, ref, ...props }: ChipLabelProps) {
  return (
    <Text
      {...props}
      className={cn('min-w-0 shrink text-sm font-medium text-foreground', className)}
      ref={ref}
    />
  );
}

ChipLabel.displayName = 'Chip.Label';

function ChipContent({ children }: ChipChildren) {
  return typeof children === 'string' || typeof children === 'number' ? (
    <ChipLabel>{children}</ChipLabel>
  ) : (
    children
  );
}

function ChipSelectable({
  accessibilityRole = 'checkbox',
  accessibilityState,
  children,
  className,
  disabled = false,
  hitSlop,
  onPressIn,
  onPressOut,
  onSelectedChange,
  ref,
  selected,
  style,
  targetSize,
  ...props
}: ChipSelectableProps) {
  const [isFunctionPressed, setIsFunctionPressed] = useState(false);
  if (disabled && isFunctionPressed) {
    setIsFunctionPressed(false);
  }
  const { handlePressIn, handlePressOut, scale } = useTactilePressScale({
    disabled,
    scaleTo: pressMotion.subtleScale,
  });
  const hasFunctionStyle = typeof style === 'function';
  // Keep as a non-fresh object so it satisfies PressableStateCallbackType both with and without Expo's web augmentation (`expo-env.d.ts`).
  const pressableState = {
    hovered: false,
    pressed: (!disabled && isFunctionPressed) || Boolean(props.testOnly_pressed),
  };
  const resolvedStyle = hasFunctionStyle ? style(pressableState) : style;
  const transform = StyleSheet.flatten(resolvedStyle)?.transform;
  const callerTransform = Array.isArray(transform) ? transform : undefined;
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [...(callerTransform ?? []), { scale: scale.get() }],
  }));

  return (
    <AnimatedChipPressable
      {...props}
      accessibilityRole={accessibilityRole}
      accessibilityState={{ ...accessibilityState, checked: selected, disabled }}
      className={cn(
        chipBaseClassName,
        targetSize === 'comfortable' && 'min-h-11',
        selected && chipSelectedClassName,
        !disabled && 'active:bg-secondary-active',
        disabled && 'opacity-40',
        className,
      )}
      disabled={disabled}
      hitSlop={hitSlop ?? (targetSize === 'comfortable' ? undefined : { bottom: 5, top: 5 })}
      onPress={() => onSelectedChange(!selected)}
      onPressIn={(event) => {
        if (hasFunctionStyle && !disabled) {
          setIsFunctionPressed(true);
        }
        handlePressIn();
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        if (hasFunctionStyle) {
          setIsFunctionPressed(false);
        }
        handlePressOut();
        onPressOut?.(event);
      }}
      ref={ref}
      style={[resolvedStyle, animatedStyle]}
    >
      <ChipContent>{children}</ChipContent>
    </AnimatedChipPressable>
  );
}

ChipSelectable.displayName = 'Chip.Selectable';

export const Chip = {
  Label: ChipLabel,
  Selectable: ChipSelectable,
};
