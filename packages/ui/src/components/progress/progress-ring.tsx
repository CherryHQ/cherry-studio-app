import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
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
import { Typography } from '../typography';

const AnimatedCircle = createAnimatedComponent(Circle);

const RING_SIZES = {
  md: {
    diameter: 96,
    strokeWidth: 7,
    valueClass: 'text-lg',
    medallionClass: 'size-11',
    iconClass: 'size-5',
  },
  lg: {
    diameter: 128,
    strokeWidth: 8,
    valueClass: 'text-2xl',
    medallionClass: 'size-14',
    iconClass: 'size-7',
  },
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
  const { diameter, strokeWidth, valueClass, medallionClass, iconClass } = RING_SIZES[size];
  const center = diameter / 2;
  const radius = center - strokeWidth / 2 - 1;
  const circumference = 2 * Math.PI * radius;
  const clamped =
    percent === null || !Number.isFinite(percent)
      ? null
      : Math.min(100, Math.max(0, Math.round(percent)));
  const isIndeterminate = clamped === null;
  const [trackColor, primaryColor, successColor, warningColor, errorColor] = useThemeColor([
    'secondary',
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

  const showOutcomeIcon =
    tone === 'error' || ((tone === 'success' || tone === 'warning') && clamped === 100);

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

  const medallionBgClass =
    tone === 'success'
      ? 'bg-success-subtle'
      : tone === 'warning'
        ? 'bg-warning-subtle'
        : 'bg-error-subtle';

  return (
    <View className="items-center gap-3" testID={testID}>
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
          <View
            className={cn(
              'items-center justify-center rounded-full',
              medallionClass,
              medallionBgClass,
            )}
          >
            {tone === 'success' ? (
              <CheckIcon accessible={false} className={cn(iconClass, 'text-success')} />
            ) : (
              <CircleAlertIcon
                accessible={false}
                className={cn(iconClass, tone === 'warning' ? 'text-warning' : 'text-error')}
              />
            )}
          </View>
        ) : isIndeterminate ? null : (
          <View className="flex-row items-baseline">
            <Text className={cn('font-semibold tabular-nums text-foreground', valueClass)}>
              {clamped}
            </Text>
            <Text className="ml-0.5 text-sm font-medium text-muted-foreground">%</Text>
          </View>
        )}
      </View>
      <View className="items-center gap-1.5 px-2">
        {size === 'lg' ? (
          <Typography.Body align="center" emphasis="strong">
            {label}
          </Typography.Body>
        ) : (
          <Typography.Compact align="center" emphasis="medium">
            {label}
          </Typography.Compact>
        )}
        {detail ? (
          tone === 'success' || tone === 'warning' ? (
            <View className="rounded-full bg-secondary px-3 py-1">
              <Typography.Caption align="center" format="numeric" tone="muted">
                {detail}
              </Typography.Caption>
            </View>
          ) : (
            <Typography.Caption align="center" format="numeric" tone="muted">
              {detail}
            </Typography.Caption>
          )
        ) : null}
      </View>
    </View>
  );
}
