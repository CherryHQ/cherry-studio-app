import { type ReactNode, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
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
import { useThemeColor } from '../../utils/use-theme-color';

const AnimatedCircle = createAnimatedComponent(Circle);

const RING_SIZES = {
  sm: { diameter: 64, strokeWidth: 6 },
  md: { diameter: 96, strokeWidth: 7 },
  lg: { diameter: 128, strokeWidth: 8 },
} as const;

const DEFAULT_SEGMENT_TONES = ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5'] as const;

export type RingChartTone =
  | 'primary'
  | 'success'
  | 'warning'
  | 'error'
  | 'chart-1'
  | 'chart-2'
  | 'chart-3'
  | 'chart-4'
  | 'chart-5';

export type RingChartSegment = {
  key?: string;
  value: number;
  tone?: RingChartTone;
};

export type RingChartProps = {
  /** Single-value progress ratio (`0..100`), or `null` for an indeterminate rotating arc. Ignored when `segments` is provided. */
  percent?: number | null;
  /** Multi-segment donut slices rendered clockwise from 12 o'clock. */
  segments?: readonly RingChartSegment[];
  /** Optional denominator for `segments`. Defaults to the sum of positive segment values. */
  total?: number;
  tone?: RingChartTone;
  size?: keyof typeof RING_SIZES;
  accessibilityLabel: string;
  children?: ReactNode;
  testID?: string;
};

/** General-purpose SVG donut chart supporting multi-segment ratios and single-value progress. */
export function RingChart({
  percent = null,
  segments,
  total,
  tone = 'primary',
  size = 'lg',
  accessibilityLabel,
  children,
  testID,
}: RingChartProps) {
  const { diameter, strokeWidth } = RING_SIZES[size];
  const center = diameter / 2;
  const radius = center - strokeWidth / 2 - 1;
  const circumference = 2 * Math.PI * radius;

  const isSegmentMode = segments !== undefined;
  const clamped =
    isSegmentMode || percent === null || !Number.isFinite(percent)
      ? null
      : Math.min(100, Math.max(0, Math.round(percent)));
  const isIndeterminate = !isSegmentMode && clamped === null;

  const [
    trackColor,
    primaryColor,
    successColor,
    warningColor,
    errorColor,
    chart1,
    chart2,
    chart3,
    chart4,
    chart5,
  ] = useThemeColor([
    'secondary',
    'primary',
    'success',
    'warning',
    'error',
    'chart-1',
    'chart-2',
    'chart-3',
    'chart-4',
    'chart-5',
  ]);

  const palette: Record<RingChartTone, string> = {
    primary: primaryColor,
    success: successColor,
    warning: warningColor,
    error: errorColor,
    'chart-1': chart1,
    'chart-2': chart2,
    'chart-3': chart3,
    'chart-4': chart4,
    'chart-5': chart5,
  };

  const reducedMotion = useLiveReducedMotion();
  const canAnimate = useAmbientMotion(isIndeterminate);
  const progress = useSharedValue(clamped === null ? 0.28 : clamped / 100);
  const rotation = useSharedValue(0);

  useEffect(() => {
    if (isSegmentMode) {
      cancelAnimation(progress);
      return;
    }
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
  }, [clamped, isIndeterminate, isSegmentMode, progress, reducedMotion]);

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

  const renderedSlices: {
    key: string;
    color: string;
    dashArray: string;
    dashOffset: number;
  }[] = [];

  if (isSegmentMode) {
    const positive = segments.filter(
      (segment) => Number.isFinite(segment.value) && segment.value > 0,
    );
    const sum = positive.reduce((acc, segment) => acc + segment.value, 0);
    const denominator = total !== undefined && Number.isFinite(total) && total > 0 ? total : sum;
    if (denominator > 0) {
      let cumulative = 0;
      for (const [index, segment] of positive.entries()) {
        const fraction = Math.min(1, Math.max(0, segment.value / denominator));
        const sliceTone =
          segment.tone ?? DEFAULT_SEGMENT_TONES[index % DEFAULT_SEGMENT_TONES.length];
        renderedSlices.push({
          key: segment.key ?? `${sliceTone}-${segment.value}-${cumulative}`,
          color: palette[sliceTone],
          dashArray: `${circumference * fraction} ${circumference}`,
          dashOffset: -circumference * cumulative,
        });
        cumulative += fraction;
      }
    }
  }

  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityLiveRegion={isSegmentMode ? undefined : 'polite'}
      accessibilityRole={isSegmentMode ? 'image' : 'progressbar'}
      accessibilityValue={
        isSegmentMode || clamped === null ? undefined : { min: 0, max: 100, now: clamped }
      }
      className="items-center justify-center"
      style={{ width: diameter, height: diameter }}
      testID={testID}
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

      {isSegmentMode ? (
        <Svg width={diameter} height={diameter} style={StyleSheet.absoluteFill}>
          <G rotation={-90} origin={`${center}, ${center}`}>
            {renderedSlices.map((slice) => (
              <Circle
                key={slice.key}
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={slice.color}
                strokeDasharray={slice.dashArray}
                strokeDashoffset={slice.dashOffset}
                strokeLinecap={renderedSlices.length === 1 ? 'round' : 'butt'}
                strokeWidth={strokeWidth}
              />
            ))}
          </G>
        </Svg>
      ) : (
        <Animated.View style={[StyleSheet.absoluteFill, spinStyle]}>
          <Svg width={diameter} height={diameter}>
            <G rotation={-90} origin={`${center}, ${center}`}>
              <AnimatedCircle
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={palette[tone]}
                strokeDasharray={`${circumference} ${circumference}`}
                strokeLinecap="round"
                strokeWidth={strokeWidth}
                animatedProps={arcProps}
              />
            </G>
          </Svg>
        </Animated.View>
      )}

      {children}
    </View>
  );
}
