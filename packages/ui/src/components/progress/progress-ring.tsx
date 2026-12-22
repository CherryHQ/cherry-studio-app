import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  createAnimatedComponent,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G } from 'react-native-svg';

import { useAmbientMotion, useLiveReducedMotion } from '../../motion-preferences';
import { ambientMotion, duration, easing } from '../../motion/tokens';
import { cn } from '../../utils';
import { useThemeColor } from '../../utils/use-theme-color';
import { Spinner } from '../loading/spinner';
import { Typography } from '../typography';

const AnimatedCircle = createAnimatedComponent(Circle);

const RING_SIZES = {
  md: { diameter: 84, strokeWidth: 6, labelClass: 'text-base' },
  lg: { diameter: 104, strokeWidth: 7, labelClass: 'text-lg' },
} as const;

export type ProgressRingTone = 'default' | 'success' | 'warning' | 'error';

export type ProgressRingProps = {
  /** A missing total displays an indeterminate rotating arc. */
  percent: number | null;
  label: string;
  detail?: string;
  tone?: ProgressRingTone;
  size?: keyof typeof RING_SIZES;
  testID?: string;
};

/** Circular progress indicator paired with a linear bar for multi-stage flows. */
export function ProgressRing({
  percent,
  label,
  detail,
  tone = 'default',
  size = 'lg',
  testID,
}: ProgressRingProps) {
  const { diameter, strokeWidth, labelClass } = RING_SIZES[size];
  const center = diameter / 2;
  const radius = center - strokeWidth / 2 - 1;
  const circumference = 2 * Math.PI * radius;
  const clamped =
    percent === null || !Number.isFinite(percent)
      ? null
      : Math.min(100, Math.max(0, Math.round(percent)));
  const isIndeterminate = clamped === null;
  const [trackColor, primaryColor, successColor, warningColor, errorColor] = useThemeColor([
    'border',
    'primary',
    'success',
    'warning',
    'error',
  ]);
  const arcColor =
    tone === 'success'
      ? successColor
      : tone === 'warning'
        ? warningColor
        : tone === 'error'
          ? errorColor
          : primaryColor;

  const reducedMotion = useLiveReducedMotion();
  const canAnimate = useAmbientMotion(isIndeterminate);
  const progress = useSharedValue(clamped === null ? 0.28 : clamped / 100);
  const rotation = useSharedValue(0);

  useEffect(() => {
    const target = clamped === null ? 0.28 : clamped / 100;
    if (reducedMotion || isIndeterminate) {
      cancelAnimation(progress);
      progress.set(target);
      return;
    }
    progress.set(
      withTiming(target, {
        duration: duration.fast,
        easing: easing.settle,
        reduceMotion: ReduceMotion.Never,
      }),
    );
    return () => cancelAnimation(progress);
  }, [clamped, isIndeterminate, progress, reducedMotion]);

  useEffect(() => {
    if (!isIndeterminate || !canAnimate) {
      cancelAnimation(rotation);
      rotation.set(0);
      return;
    }
    rotation.set(0);
    rotation.set(
      withRepeat(
        withTiming(360, {
          duration: ambientMotion.shimmerDuration,
          easing: easing.linear,
        }),
        -1,
        false,
        undefined,
        ReduceMotion.Never,
      ),
    );
    return () => cancelAnimation(rotation);
  }, [canAnimate, isIndeterminate, rotation]);

  const arcProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - progress.get()),
    strokeOpacity: progress.get() > 0 ? 1 : 0,
  }));

  const spinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.get()}deg` }],
  }));

  const showOutcomeIcon =
    tone === 'error' || ((tone === 'success' || tone === 'warning') && clamped === 100);

  return (
    <View className="items-center gap-2.5" testID={testID}>
      <View
        accessible
        accessibilityLabel={label}
        accessibilityLiveRegion="polite"
        accessibilityRole="progressbar"
        accessibilityValue={clamped === null ? undefined : { min: 0, max: 100, now: clamped }}
        className="items-center justify-center"
        style={{ width: diameter, height: diameter }}
      >
        <Svg width={diameter} height={diameter} style={StyleSheet.absoluteFill}>
          <Circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            stroke={trackColor}
            strokeWidth={strokeWidth}
          />
        </Svg>
        <Animated.View style={[StyleSheet.absoluteFill, spinStyle]}>
          <Svg width={diameter} height={diameter}>
            <G rotation={-90} origin={`${center}, ${center}`}>
              <AnimatedCircle
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={arcColor}
                strokeDasharray={`${circumference} ${circumference}`}
                strokeLinecap="round"
                strokeWidth={strokeWidth}
                animatedProps={arcProps}
              />
            </G>
          </Svg>
        </Animated.View>
        {showOutcomeIcon ? (
          tone === 'success' ? (
            <CircleCheckIcon accessible={false} className="size-7 text-success" />
          ) : (
            <CircleAlertIcon
              accessible={false}
              className={cn('size-7', tone === 'warning' ? 'text-warning' : 'text-error')}
            />
          )
        ) : isIndeterminate ? (
          <Spinner size="sm" />
        ) : (
          <Text className={cn('font-semibold tabular-nums text-foreground', labelClass)}>
            {clamped}%
          </Text>
        )}
      </View>
      <View className="items-center gap-0.5">
        <Typography.Compact align="center" emphasis="medium">
          {label}
        </Typography.Compact>
        {detail ? (
          <Typography.Caption align="center" format="numeric">
            {detail}
          </Typography.Caption>
        ) : null}
      </View>
    </View>
  );
}
