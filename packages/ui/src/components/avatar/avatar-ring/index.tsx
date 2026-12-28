import { type PropsWithChildren, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  createAnimatedComponent,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G } from 'react-native-svg';

import { useLiveReducedMotion } from '../../../motion-preferences';
import { duration, easing } from '../../../motion/tokens';
import { useThemeColor } from '../../../utils/use-theme-color';
import { Image, type ImageProps } from '../../image';

export type AvatarRingProps = PropsWithChildren<{
  active: boolean;
  artwork: ImageProps['source'];
  ratio?: number;
  size?: number;
}>;
const AnimatedCircle = createAnimatedComponent(Circle);
const morph = {
  duration: duration.slow,
  easing: easing.inOut,
  reduceMotion: ReduceMotion.Never,
};

/** A single glint on appearance. The same rim then recedes to the current window's fraction. */
export function AvatarRing({ artwork, active, children, ratio, size = 44 }: AvatarRingProps) {
  const center = size / 2;
  const strokeWidth = 2;
  const radius = center - 1.5;
  const circumference = 2 * Math.PI * radius;
  const rim = { cx: center, cy: center, r: radius, fill: 'none', strokeWidth } as const;
  const origin = `${center}, ${center}`;
  const [progressColor, track, glintColor] = useThemeColor([
    'primary',
    'border-strong',
    'constant-white',
  ]);
  const reducedMotion = useLiveReducedMotion();
  const glint = useSharedValue(0);
  useEffect(() => {
    glint.set(0);
    if (active && !reducedMotion) {
      glint.set(withTiming(1, { ...morph, duration: duration.slow * 2 }));
    }
    return () => cancelAnimation(glint);
  }, [active, glint, reducedMotion]);

  const quotaOpacity = useDerivedValue(() => {
    const target = ratio === undefined ? 0 : 1;
    return active && !reducedMotion ? withTiming(target, morph) : target;
  });
  const fraction = useDerivedValue(() => {
    const target = ratio ?? 1;
    return active && !reducedMotion ? withTiming(target, morph) : target;
  });
  const artworkStyle = useAnimatedStyle(() => ({ opacity: 1 - quotaOpacity.get() }));
  const quotaStyle = useAnimatedStyle(() => ({ opacity: quotaOpacity.get() }));
  const arcProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - fraction.get()),
    strokeOpacity: fraction.get() > 0 ? 1 : 0,
  }));
  const glintProps = useAnimatedProps(() => ({
    strokeDashoffset: -circumference * (0.6 + 0.56 * glint.get()),
    strokeOpacity: 0.9 * Math.sin(Math.PI * glint.get()),
  }));

  return (
    <View
      aria-hidden
      className="shrink-0 items-center justify-center"
      pointerEvents="none"
      style={{ width: size, height: size }}
    >
      {children}
      <Animated.View style={[StyleSheet.absoluteFill, artworkStyle]}>
        <Image contentFit="contain" source={artwork} style={StyleSheet.absoluteFill} />
        <Svg width={size} height={size}>
          <AnimatedCircle
            {...rim}
            animatedProps={glintProps}
            rotation={-90}
            origin={origin}
            stroke={glintColor}
            strokeDasharray={[3, circumference - 3]}
            strokeLinecap="round"
          />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, quotaStyle]}>
        <Svg width={size} height={size}>
          <G rotation={-90} origin={origin}>
            <Circle {...rim} stroke={track} />
            <AnimatedCircle
              {...rim}
              animatedProps={arcProps}
              stroke={progressColor}
              strokeDasharray={[circumference, circumference]}
              strokeLinecap="round"
            />
          </G>
        </Svg>
      </Animated.View>
    </View>
  );
}
