import { type ReactNode, useEffect } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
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

import { ValueRow } from '../../components/section/value-row';
import { Typography } from '../../components/typography';
import { ContentStack, Inline } from '../../layout/content-stack';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { useAmbientMotion, useLiveReducedMotion } from '../../motion-preferences';
import { ambientMotion, duration, easing } from '../../motion/tokens';
import { useThemeColor } from '../../utils/use-theme-color';
import { ChartEmpty } from '../shared/chart-empty';
import { CHART_RING_BG_CLASSES, CHART_RING_TOKENS, stableTokenAt } from '../shared/palette';

const AnimatedCircle = createAnimatedComponent(Circle);

const RING_SIZES = {
  sm: { diameter: 64, strokeWidth: 6 },
  md: { diameter: 96, strokeWidth: 7 },
  lg: { diameter: 128, strokeWidth: 8 },
} as const;

const BREAKDOWN_RING_DIAMETER = 144;
const BREAKDOWN_RING_STROKE = 18;
const BREAKDOWN_SLICE_GAP = 2;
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

export type RingChartItem = {
  key: string;
  label: string;
  value: number | null;
  /** Optional stable key for consistent category color across reorders. */
  colorKey?: string;
};

export type RingChartProps = {
  /** Single-value progress ratio (`0..100`), or `null` for an indeterminate rotating arc. Ignored when `segments` or `items` is provided. */
  percent?: number | null;
  /** Multi-segment donut slices rendered clockwise from 12 o'clock. */
  segments?: readonly RingChartSegment[];
  /** Labeled pure-display breakdown mode with center total and legend shares. */
  items?: readonly RingChartItem[];
  /** Optional denominator for `segments`. Defaults to the sum of positive segment values. */
  total?: number;
  tone?: RingChartTone;
  size?: keyof typeof RING_SIZES;
  accessibilityLabel: string;
  formatValue?: (value: number | null) => string;
  formatPercent?: (ratio: number) => string;
  totalLabel?: string;
  emptyLabel?: string;
  children?: ReactNode;
  testID?: string;
};

const defaultFormatValue = (value: number | null) => (value === null ? '—' : String(value));
const defaultFormatPercent = (ratio: number) => `${(ratio * 100).toFixed(1)}%`;

function RingBreakdown({
  items,
  accessibilityLabel,
  formatValue = defaultFormatValue,
  formatPercent = defaultFormatPercent,
  totalLabel,
  emptyLabel,
  testID,
}: {
  items: readonly RingChartItem[];
  accessibilityLabel: string;
  formatValue?: (value: number | null) => string;
  formatPercent?: (ratio: number) => string;
  totalLabel?: string;
  emptyLabel?: string;
  testID?: string;
}) {
  const { width, onLayout } = useLayoutWidth();
  const { fontScale } = useWindowDimensions();
  const [trackColor, ...sliceColors] = useThemeColor(['secondary', ...CHART_RING_TOKENS]);

  if (items.length === 0) {
    return <ChartEmpty label={emptyLabel ?? accessibilityLabel} variant="ring" />;
  }

  const hasInvalidValue = items.some(
    (item) => item.value === null || !Number.isFinite(item.value) || item.value < 0,
  );
  const sum = hasInvalidValue ? 0 : items.reduce((acc, item) => acc + (item.value ?? 0), 0);

  if (hasInvalidValue || !Number.isFinite(sum) || sum <= 0) {
    return (
      <View testID={testID}>
        <ContentStack gap="compact">
          {items.map((item) => (
            <ValueRow
              key={item.key}
              label={item.label}
              value={formatValue(item.value)}
              variant="detail"
            />
          ))}
        </ContentStack>
      </View>
    );
  }

  const center = BREAKDOWN_RING_DIAMETER / 2;
  const radius = center - BREAKDOWN_RING_STROKE / 2 - 1;
  const circumference = 2 * Math.PI * radius;

  const positiveCount = items.filter((item) => (item.value ?? 0) > 0).length;
  let cumulative = 0;
  const slices = items.map((item, index) => {
    const rawValue = item.value ?? 0;
    const ratio = rawValue / sum;
    const colorIndex = item.colorKey
      ? stableTokenAt(item.colorKey, index, sliceColors.length)
      : index % sliceColors.length;
    const arcLength = circumference * ratio;
    // Omit visual gap when a slice is too small so tiny segments remain true to proportion.
    const applyGap = positiveCount > 1 && arcLength > BREAKDOWN_SLICE_GAP * 3;
    const drawLength = applyGap ? arcLength - BREAKDOWN_SLICE_GAP : arcLength;
    const offset = -circumference * cumulative - (applyGap ? BREAKDOWN_SLICE_GAP / 2 : 0);
    cumulative += ratio;
    return {
      item,
      ratio,
      color: sliceColors[colorIndex],
      dotClass: CHART_RING_BG_CLASSES[colorIndex],
      drawLength,
      offset,
    };
  });

  const formattedTotal = formatValue(sum);
  const stacked = fontScale > 1.2 || (width > 0 && width < 280);
  const spoken = [
    accessibilityLabel,
    `${totalLabel ?? ''} ${formattedTotal}`.trim(),
    ...slices.map(
      ({ item, ratio }) => `${item.label} ${formatValue(item.value)} (${formatPercent(ratio)})`,
    ),
  ].join(', ');

  const donut = (
    <View
      className="items-center justify-center self-center"
      style={{ width: BREAKDOWN_RING_DIAMETER, height: BREAKDOWN_RING_DIAMETER }}
    >
      <Svg
        width={BREAKDOWN_RING_DIAMETER}
        height={BREAKDOWN_RING_DIAMETER}
        style={StyleSheet.absoluteFill}
      >
        <Circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={BREAKDOWN_RING_STROKE}
        />
        <G rotation={-90} origin={`${center}, ${center}`}>
          {slices.map(({ item, color, drawLength, offset }) =>
            drawLength > 0 ? (
              <Circle
                key={item.key}
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={color}
                strokeDasharray={`${drawLength} ${circumference}`}
                strokeDashoffset={offset}
                strokeLinecap="butt"
                strokeWidth={BREAKDOWN_RING_STROKE}
              />
            ) : null,
          )}
        </G>
      </Svg>
      <View className="max-w-24 items-center justify-center">
        {totalLabel ? (
          <Typography.Caption align="center" numberOfLines={1}>
            {totalLabel}
          </Typography.Caption>
        ) : null}
        <Typography.SectionTitle align="center" format="numeric" fit="shrink">
          {formattedTotal}
        </Typography.SectionTitle>
      </View>
    </View>
  );

  const legend = (
    <View className={stacked ? 'w-full' : 'min-w-0 flex-1'}>
      <ContentStack gap="compact">
        {slices.map(({ item, ratio, dotClass }) => (
          <Inline key={item.key} align="baseline" justify="between" gap="compact">
            <Inline align="center" gap="snug" size="remaining">
              <View className={`size-2 rounded-full ${dotClass}`} />
              <Typography.Compact fit="remaining" numberOfLines={2}>
                {item.label}
              </Typography.Compact>
            </Inline>
            <Inline align="baseline" gap="snug">
              <Typography.Compact emphasis="medium" format="numeric">
                {formatValue(item.value)}
              </Typography.Compact>
              <Typography.Caption format="numeric">{formatPercent(ratio)}</Typography.Caption>
            </Inline>
          </Inline>
        ))}
      </ContentStack>
    </View>
  );

  return (
    <View
      onLayout={onLayout}
      accessible
      accessibilityRole="image"
      accessibilityLabel={spoken}
      testID={testID}
    >
      {stacked ? (
        <ContentStack gap="section">
          {donut}
          {legend}
        </ContentStack>
      ) : (
        <Inline align="center" gap="section">
          {donut}
          {legend}
        </Inline>
      )}
    </View>
  );
}

function RingProgressOrSegments({
  percent = null,
  segments,
  total,
  tone = 'primary',
  size = 'lg',
  accessibilityLabel,
  children,
  testID,
}: Omit<RingChartProps, 'items' | 'formatValue' | 'formatPercent' | 'totalLabel' | 'emptyLabel'>) {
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

/** General-purpose SVG donut chart supporting pure-display breakdowns, multi-segment ratios, and progress arcs. */
export function RingChart(props: RingChartProps) {
  if (props.items !== undefined) {
    return (
      <RingBreakdown
        items={props.items}
        accessibilityLabel={props.accessibilityLabel}
        formatValue={props.formatValue}
        formatPercent={props.formatPercent}
        totalLabel={props.totalLabel}
        emptyLabel={props.emptyLabel}
        testID={props.testID}
      />
    );
  }
  return <RingProgressOrSegments {...props} />;
}
