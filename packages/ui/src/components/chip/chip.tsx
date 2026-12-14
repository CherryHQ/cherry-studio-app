import XIcon from '@cherrystudio/app-icons/icons/x';
import { useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { createAnimatedComponent, useAnimatedStyle } from 'react-native-reanimated';

import { pressMotion } from '../../motion';
import { cn } from '../../utils';
import { useTactilePressScale } from '../button/use-tactile-press';

type ChipChildren = {
  children: ReactNode;
};

export type ChipLabelProps = ComponentPropsWithRef<typeof Text> & {
  className?: string;
};

export type ChipTagProps = Omit<ComponentPropsWithRef<typeof View>, 'children'> &
  ChipChildren & {
    className?: string;
  };

export type ChipSelectableProps = Omit<
  ComponentPropsWithRef<typeof Pressable>,
  'children' | 'disabled' | 'onPress'
> &
  ChipChildren & {
    className?: string;
    disabled?: boolean;
    targetSize?: 'default' | 'comfortable';
    onSelectedChange: (selected: boolean) => void;
    selected: boolean;
  };

export type ChipRemovableProps = Omit<ComponentPropsWithRef<typeof View>, 'children'> &
  ChipChildren & {
    className?: string;
    disabled?: boolean;
    onRemove: () => void;
    removeAccessibilityLabel: string;
  };

const chipBaseClassName =
  'min-w-0 flex-row self-start items-center overflow-hidden rounded-full border border-border bg-secondary px-3 py-1.5';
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

function ChipTag({ children, className, ref, ...props }: ChipTagProps) {
  return (
    <View {...props} className={cn(chipBaseClassName, className)} ref={ref}>
      <ChipContent>{children}</ChipContent>
    </View>
  );
}

ChipTag.displayName = 'Chip.Tag';

function ChipSelectable({
  accessibilityRole = 'checkbox',
  accessibilityState,
  children,
  className,
  disabled = false,
  onPressIn,
  onPressOut,
  targetSize,
  onSelectedChange,
  ref,
  selected,
  style,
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
        disabled && 'opacity-disabled',
        className,
      )}
      disabled={disabled}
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

function ChipRemovable({
  children,
  className,
  disabled = false,
  onRemove,
  ref,
  removeAccessibilityLabel,
  ...props
}: ChipRemovableProps) {
  return (
    <View
      {...props}
      className={cn(
        chipBaseClassName,
        chipSelectedClassName,
        'gap-1.5 pr-1.5',
        disabled && 'opacity-disabled',
        className,
      )}
      ref={ref}
    >
      <ChipContent>{children}</ChipContent>
      <Pressable
        accessibilityLabel={removeAccessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        className="shrink-0 items-center justify-center rounded-full p-1 active:bg-secondary-active"
        disabled={disabled}
        hitSlop={6}
        onPress={onRemove}
      >
        <XIcon className="size-3.5 text-muted-foreground" />
      </Pressable>
    </View>
  );
}

ChipRemovable.displayName = 'Chip.Removable';

function Note({
  children,
  testID,
  truncate,
}: {
  children: string;
  testID?: string;
  truncate?: boolean;
}) {
  return (
    <ChipTag className={truncate ? 'shrink px-2 py-1' : 'px-2 py-0.5'} testID={testID}>
      <ChipLabel className="text-xs" numberOfLines={truncate ? 1 : undefined}>
        {children}
      </ChipLabel>
    </ChipTag>
  );
}

export const Chip = {
  Note,
  Label: ChipLabel,
  Removable: ChipRemovable,
  Selectable: ChipSelectable,
  Tag: ChipTag,
};
