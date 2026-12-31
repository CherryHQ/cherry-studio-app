import CheckIcon from '@cherrystudio/app-icons/icons/check';
import { type ComponentPropsWithRef, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useLiveReducedMotion } from '../../motion-preferences';
import { spring } from '../../motion/tokens';
import { cn } from '../../utils/cn';
import { LockedMark } from '../locked/locked-mark';

export type SelectionIndicatorVariant = 'default' | 'overlay';
/** Omitted for a list selection mark; a form picks the shape that tells single from multiple. */
export type SelectionIndicatorControl = 'checkbox' | 'radio';

export type SelectionIndicatorProps = Omit<
  ComponentPropsWithRef<typeof View>,
  'accessibilityElementsHidden' | 'children' | 'hitSlop' | 'importantForAccessibility' | 'style'
> & {
  className?: string;
  control?: SelectionIndicatorControl;
  disabled?: boolean;
  /** The item cannot be selected because someone else owns it: the owner's mark takes its place. */
  locked?: boolean;
  /** Resets the mark immediately when a recycled list cell switches to a different item. */
  recyclingKey?: string;
  selected: boolean;
  variant?: SelectionIndicatorVariant;
};

/** Visual feedback for a parent checkbox or radio row; it is never a second control. */
export function SelectionIndicator({
  className,
  control,
  disabled = false,
  locked = false,
  recyclingKey,
  ref,
  selected,
  variant = 'default',
  ...props
}: SelectionIndicatorProps) {
  const [markState, setMarkState] = useState({
    animateMount: false,
    mounted: selected,
    recyclingKey,
    selected,
  });
  if (markState.recyclingKey !== recyclingKey) {
    setMarkState({ animateMount: false, mounted: selected, recyclingKey, selected });
  } else if (markState.selected !== selected) {
    setMarkState({
      animateMount: !markState.mounted && selected,
      mounted: true,
      recyclingKey,
      selected,
    });
  }
  const handleHidden = useCallback(() => {
    setMarkState((current) =>
      !current.selected && current.mounted ? { ...current, mounted: false } : current,
    );
  }, []);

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
      {markState.mounted ? (
        <SelectionMark
          animateMount={markState.animateMount}
          control={control}
          onHidden={handleHidden}
          recyclingKey={recyclingKey}
          selected={selected}
        />
      ) : null}
    </View>
  );
}

function SelectionMark({
  animateMount,
  control,
  onHidden,
  recyclingKey,
  selected,
}: Pick<SelectionIndicatorProps, 'control' | 'recyclingKey' | 'selected'> & {
  animateMount: boolean;
  onHidden: () => void;
}) {
  const target = selected ? 1 : 0;
  const reduced = useLiveReducedMotion();
  const initialProgress = animateMount && !reduced ? 0 : target;
  const progress = useSharedValue(initialProgress);
  const previousRef = useRef({ recyclingKey, target: initialProgress });
  const onHiddenRef = useRef(onHidden);
  useLayoutEffect(() => {
    onHiddenRef.current = onHidden;
  }, [onHidden]);
  useLayoutEffect(() => {
    let current = true;
    const finishHide = () => {
      if (current) onHiddenRef.current();
    };
    const isRecycled = previousRef.current.recyclingKey !== recyclingKey;
    const hasTargetChanged = previousRef.current.target !== target;
    previousRef.current = { recyclingKey, target };

    if (reduced || isRecycled) {
      cancelAnimation(progress);
      progress.set(target);
      if (target === 0) finishHide();
    } else if (hasTargetChanged) {
      progress.set(
        withSpring(target, spring.morph, (finished) => {
          if (finished && target === 0) scheduleOnRN(finishHide);
        }),
      );
    }
    return () => {
      current = false;
    };
  }, [progress, recyclingKey, reduced, target]);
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
