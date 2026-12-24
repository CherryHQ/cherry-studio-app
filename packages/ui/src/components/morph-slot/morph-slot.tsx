import { type ReactNode, useState } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';

import { useLiveReducedMotion } from '../../motion-preferences';
import { getPresenceMotion } from '../../motion/presence/presence';
import { cn } from '../../utils/cn';

export type MorphSlotProps = {
  slotKey: string;
  children: ReactNode;
  centered?: boolean;
  className?: string;
  style?: StyleProp<ViewStyle>;
  animated?: boolean;
  variant?: 'fade-scale' | 'glass-swap';
};

export function MorphSlot({
  animated = true,
  children,
  centered,
  className,
  slotKey,
  style,
  variant = 'fade-scale',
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
    <View
      className={centered ? cn('items-center justify-center', className) : className}
      style={style}
    >
      <LayoutAnimationConfig key={previous.boundaryKey} skipEntering skipExiting>
        <Animated.View key={slotKey} {...getPresenceMotion(variant, !shouldAnimate)}>
          {children}
        </Animated.View>
      </LayoutAnimationConfig>
    </View>
  );
}
