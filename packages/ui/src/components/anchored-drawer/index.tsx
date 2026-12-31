import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useLiveReducedMotion } from '../../motion-preferences';
import { spring } from '../../motion/tokens';
import { cn } from '../../utils/cn';

const DRAWER_SPRING = { ...spring.settle, reduceMotion: ReduceMotion.Never };

export type AnchoredDrawerProps = {
  open: boolean;
  children: ReactNode;
  anchor?: 'top' | 'bottom';
  bounceKey?: number | string;
  className?: string;
  contentClassName?: string;
  testID?: string;
};

/** Clips an inline panel during travel and lets its content size naturally once open. */
export function AnchoredDrawer({
  open,
  children,
  anchor = 'top',
  bounceKey,
  className,
  contentClassName,
  testID,
}: AnchoredDrawerProps) {
  const reducedMotion = useLiveReducedMotion();
  const [measuredHeight, setMeasuredHeight] = useState<number>();
  const [isSettledOpen, setIsSettledOpen] = useState(open && reducedMotion);
  if ((!open || reducedMotion) && isSettledOpen !== open) setIsSettledOpen(open);

  const height = useSharedValue<number | 'auto'>(isSettledOpen ? 'auto' : 0);
  const progress = useSharedValue(isSettledOpen ? 1 : 0);
  const pulse = useSharedValue(0);
  const wasSettledOpenRef = useRef(isSettledOpen);
  const previousBounceKey = useRef(bounceKey);
  const direction = anchor === 'top' ? -1 : 1;

  useLayoutEffect(() => {
    const wasSettledOpen = wasSettledOpenRef.current;
    wasSettledOpenRef.current = isSettledOpen;
    if (isSettledOpen) {
      // Release the clip after React has put the measuring view back into normal flow.
      height.set('auto');
    } else if (reducedMotion) {
      height.set(0);
    } else if (open && measuredHeight !== undefined) {
      let isCurrent = true;
      const settleOpen = () => {
        if (isCurrent) setIsSettledOpen(true);
      };
      height.set(
        withSpring(measuredHeight, DRAWER_SPRING, (finished) => {
          if (finished) scheduleOnRN(settleOpen);
        }),
      );
      return () => {
        isCurrent = false;
      };
    } else if (!open) {
      if (wasSettledOpen) height.set(measuredHeight ?? 0);
      height.set(withSpring(0, DRAWER_SPRING));
    }
  }, [height, isSettledOpen, measuredHeight, open, reducedMotion]);

  useLayoutEffect(() => {
    const target = open ? 1 : 0;
    progress.set(reducedMotion ? target : withSpring(target, DRAWER_SPRING));
  }, [open, progress, reducedMotion]);

  useLayoutEffect(() => {
    const changed = !Object.is(previousBounceKey.current, bounceKey);
    previousBounceKey.current = bounceKey;
    if (!open || reducedMotion) pulse.set(0);
    else if (changed)
      pulse.set(withSequence(withSpring(1, DRAWER_SPRING), withSpring(0, DRAWER_SPRING)));
  }, [bounceKey, open, pulse, reducedMotion]);

  const clipStyle = useAnimatedStyle(() => ({ height: height.get() }));
  const contentStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transformOrigin: anchor,
    transform: [
      { translateY: direction * (8 * (1 - progress.get()) + 2 * pulse.get()) },
      { scale: 0.94 + 0.06 * progress.get() - 0.015 * pulse.get() },
    ],
  }));

  return (
    <Animated.View
      accessibilityElementsHidden={!open}
      className={cn('overflow-hidden', anchor === 'bottom' && 'justify-end', className)}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      pointerEvents={open ? 'auto' : 'none'}
      style={clipStyle}
      testID={testID}
    >
      <Animated.View
        className={
          open && !isSettledOpen
            ? anchor === 'top'
              ? 'absolute inset-x-0 top-0'
              : 'absolute inset-x-0 bottom-0'
            : undefined
        }
        onLayout={({ nativeEvent }) => setMeasuredHeight(Math.ceil(nativeEvent.layout.height))}
        style={contentStyle}
      >
        <View className={contentClassName}>{children}</View>
      </Animated.View>
    </Animated.View>
  );
}
