import Animated, { type CSSAnimationProperties, useAnimatedStyle } from 'react-native-reanimated';

import { useAmbientMotion } from '../../../motion-preferences';
import { ambientMotion } from '../../../motion/tokens';
import { useBreathingOpacity } from '../../../motion/use-breathing-opacity';

const PULSE_ANIMATION = {
  animationDuration: ambientMotion.pulseDuration,
  animationFillMode: 'both',
  animationIterationCount: 'infinite',
  animationName: {
    from: { opacity: 1 },
    '50%': { opacity: 0.4 },
    to: { opacity: 1 },
  },
  animationTimingFunction: 'ease-in-out',
} satisfies CSSAnimationProperties;
const IDLE_DOT_STYLE = {
  animationName: 'none',
  animationDuration: 0,
} satisfies CSSAnimationProperties;

const tones = {
  primary: 'bg-primary',
  muted: 'bg-muted-foreground',
  warning: 'bg-warning',
  destructive: 'bg-destructive',
} as const;
export type ActivityDotTone = keyof typeof tones;
export type ActivityDotProps = {
  active?: boolean;
  tone?: ActivityDotTone;
  placement?: 'inline' | 'corner';
};

function StatusDot({ active = false, tone = 'primary', placement = 'inline' }: ActivityDotProps) {
  const isAnimating = useAmbientMotion(active);
  return (
    <Animated.View
      pointerEvents={placement === 'corner' ? 'none' : undefined}
      className={`size-1.5 shrink-0 rounded-full ${tones[tone]} ${placement === 'corner' ? 'absolute end-1.5 top-1.5' : ''}`}
      style={isAnimating ? PULSE_ANIMATION : IDLE_DOT_STYLE}
    />
  );
}

function RecordingDot() {
  const opacity = useBreathingOpacity({
    active: true,
    minOpacity: 0.45,
    maxOpacity: 1,
    restingOpacity: 1,
    durationMs: ambientMotion.pulseDuration / 2,
  });
  const style = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return <Animated.View className="size-2 rounded-full bg-destructive" style={style} />;
}

export const ActivityDot = Object.assign(StatusDot, { Recording: RecordingDot });
