import CheckIcon from '@cherrystudio/app-icons/icons/check';
import { type ComponentPropsWithRef, useLayoutEffect, useRef } from 'react';
import { View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { spring } from '../../motion';
import { cn } from '../../utils';
import { LockedMark } from '../locked/locked-mark';

export type SelectionIndicatorVariant = 'default' | 'overlay';
/** Omitted for a list selection mark; a form picks the shape that tells single from multiple. */
export type SelectionIndicatorControl = 'checkbox' | 'radio';

export type SelectionIndicatorProps = Omit<
  ComponentPropsWithRef<typeof View>,
  'accessibilityElementsHidden' | 'children' | 'importantForAccessibility'
> & {
  className?: string;
  control?: SelectionIndicatorControl;
  disabled?: boolean;
  /** The item cannot be selected because someone else owns it: the owner's mark takes its place. */
  locked?: boolean;
  selected: boolean;
  variant?: SelectionIndicatorVariant;
};

/** Visual feedback for a parent checkbox or radio row; it is never a second control. */
export function SelectionIndicator({
  className,
  control,
  disabled = false,
  locked = false,
  ref,
  selected,
  variant = 'default',
  ...props
}: SelectionIndicatorProps) {
  if (locked) {
    return (
      <View
        {...props}
        accessibilityElementsHidden
        className={cn('size-6 shrink-0 items-center justify-center', className)}
        importantForAccessibility="no"
        ref={ref}
      >
        <LockedMark />
      </View>
    );
  }
  return (
    <View
      {...props}
      accessibilityElementsHidden
      className={cn(
        'size-6 shrink-0 items-center justify-center',
        control === 'checkbox' ? 'rounded-md' : 'rounded-full',
        selected ? 'bg-foreground' : 'border-2 border-border-strong',
        !selected && variant === 'overlay' && 'bg-constant-black/30',
        disabled && 'opacity-40',
        className,
      )}
      importantForAccessibility="no"
      ref={ref}
    >
      <SelectionMark control={control} selected={selected} />
    </View>
  );
}

function SelectionMark({
  control,
  selected,
}: Pick<SelectionIndicatorProps, 'control' | 'selected'>) {
  const target = selected ? 1 : 0;
  const reduced = useReducedMotion();
  const progress = useSharedValue(target);
  const previousTarget = useRef(target);
  useLayoutEffect(() => {
    if (reduced) {
      progress.set(target);
    } else if (previousTarget.current !== target) {
      progress.set(withSpring(target, spring.morph));
    }
    previousTarget.current = target;
  }, [progress, reduced, target]);
  const style = useAnimatedStyle(() => {
    const visibility = Math.min(1, Math.max(0, progress.get()));
    return { opacity: visibility, transform: [{ scale: 0.75 + 0.25 * visibility }] };
  });

  return (
    <Animated.View style={style}>
      {control === 'radio' ? (
        <View className="size-2.5 rounded-full bg-background" />
      ) : (
        <CheckIcon className="size-4 text-background" />
      )}
    </Animated.View>
  );
}
