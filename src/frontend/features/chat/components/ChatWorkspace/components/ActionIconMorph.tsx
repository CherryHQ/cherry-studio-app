import { spring } from '@cherrystudio/ui/motion';
import { cn } from '@cherrystudio/ui/utils';
import { type ReactNode, useLayoutEffect, useState } from 'react';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

/** Keep the button's icon slot stable. Only a replacement glyph starts a spring. */
export function ActionIconMorph({
  children,
  className,
  iconKey,
}: {
  children: ReactNode;
  className?: string;
  iconKey: string;
}) {
  const [swap, setSwap] = useState({ iconKey, animated: false });
  if (swap.iconKey !== iconKey) setSwap({ iconKey, animated: true });
  const reducedMotion = useReducedMotion();

  return (
    <ActionIconGlyph animate={swap.animated && !reducedMotion} className={className} key={iconKey}>
      {children}
    </ActionIconGlyph>
  );
}

function ActionIconGlyph({
  animate,
  children,
  className,
}: {
  animate: boolean;
  children: ReactNode;
  className?: string;
}) {
  const progress = useSharedValue(animate ? 0 : 1);
  useLayoutEffect(() => {
    progress.set(
      animate ? withSpring(1, { ...spring.morph, reduceMotion: ReduceMotion.System }) : 1,
    );
    return () => cancelAnimation(progress);
  }, [animate, progress]);

  const style = useAnimatedStyle(() => {
    const value = progress.get();
    return {
      opacity: Math.min(1, Math.max(0, value)),
      transform: [{ scale: 0.85 + 0.15 * value }],
    };
  });
  return (
    <Animated.View className={cn('items-center justify-center', className)} style={style}>
      {children}
    </Animated.View>
  );
}
