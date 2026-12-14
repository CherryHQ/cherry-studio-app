import { type ReactNode, useState } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import Animated, {
  type EntryExitAnimationFunction,
  LayoutAnimationConfig,
  ReduceMotion,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { duration, easing, spring } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';

export type MorphSlotProps = {
  slotKey: string;
  children: ReactNode;
  className?: string;
  style?: StyleProp<ViewStyle>;
  animated?: boolean;
};

// The live preference gates both transitions, overriding Reanimated's startup snapshot.
const swapTiming = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
};
const swapSpring = { ...spring.morph, reduceMotion: ReduceMotion.Never };
const swapScale = 0.9;

const slotEnter: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ scale: swapScale }] },
    animations: {
      opacity: withTiming(1, swapTiming),
      transform: [{ scale: withSpring(1, swapSpring) }],
    },
  };
};

const slotExit: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withTiming(0, swapTiming),
      transform: [{ scale: withSpring(swapScale, swapSpring) }],
    },
  };
};

export function MorphSlot({
  animated = true,
  children,
  className,
  slotKey,
  style,
}: MorphSlotProps) {
  const reducedMotion = useLiveReducedMotion();
  const shouldAnimate = animated && !reducedMotion;
  const [previous, setPrevious] = useState({ slotKey, shouldAnimate, boundaryKey: 0 });

  if (slotKey !== previous.slotKey || shouldAnimate !== previous.shouldAnimate) {
    // A swap that turns off motion must also skip the outgoing view's registered exit.
    const skipOutgoing = slotKey !== previous.slotKey && previous.shouldAnimate && !shouldAnimate;
    setPrevious({
      slotKey,
      shouldAnimate,
      boundaryKey: previous.boundaryKey + Number(skipOutgoing),
    });
  }

  return (
    <View className={className} style={style}>
      <LayoutAnimationConfig key={previous.boundaryKey} skipEntering skipExiting>
        <Animated.View
          key={slotKey}
          entering={shouldAnimate ? slotEnter : undefined}
          exiting={shouldAnimate ? slotExit : undefined}
        >
          {children}
        </Animated.View>
      </LayoutAnimationConfig>
    </View>
  );
}
