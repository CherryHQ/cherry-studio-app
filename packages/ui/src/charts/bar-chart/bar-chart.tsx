import { useLayoutEffect } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import { Typography } from '../../components/typography';
import { Inline } from '../../layout/content-stack';
import { pickBarLabelIndices } from '../shared/key-points';
import { barColors, CHART_SERIES_BG_CLASSES, type ChartSeries } from '../shared/palette';
import { sharedScale } from '../shared/scale';
import { useChartGesture } from '../shared/use-chart-gesture';
import { useMeasuredWidth } from '../shared/use-measured-width';

export type BarChartMode = 'single' | 'grouped' | 'stacked';

export type BarChartPoint = {
  key: string;
  label: string;
  /** Single-series value (positive or negative). Null distinguishes a gap from a measured zero. */
  value: number | null;
  /** Optional multi-series values for grouped or stacked modes. */
  values?: readonly (number | null)[];
  /** Stacked top to bottom. Each color identifies one series in the stack. */
  segments?: readonly { color: ChartSeries; value: number }[];
};

export type BarChartProps = {
  points: readonly BarChartPoint[];
  mode?: BarChartMode;
  series?: readonly string[];
  color?: ChartSeries;
  height?: number;
  isEmpty?: boolean;
  selectedIndex?: number;
  /** Omit for strictly pure-display rendering with zero gesture handlers. */
  onSelectIndex?: (index: number | undefined) => void;
  /** Route a scrub preview separately when the selection writes to saved state. */
  onPreviewIndex?: (index: number | undefined) => void;
  formatTick: (value: number) => string;
  formatValue?: (value: number | null) => string;
  showValues?: boolean;
  accessibilityLabel: string;
  accessibilityValueText?: string;
  testID?: string;
};

type BarSummary = {
  value: number | null;
  text: string;
};

const levelKeys = ['high', 'middle', 'low'];

function computeScaleInputs(bars: readonly BarChartPoint[], mode: BarChartMode): (number | null)[] {
  if (mode === 'grouped') {
    return bars.flatMap((bar) => (bar.values ? [...bar.values] : [bar.value]));
  }
  if (mode === 'stacked') {
    const out: (number | null)[] = [];
    for (const bar of bars) {
      if (bar.values) {
        let posSum = 0;
        let negSum = 0;
        for (const v of bar.values) {
          if (v === null || !Number.isFinite(v)) continue;
          if (v >= 0) posSum += v;
          else negSum += v;
        }
        out.push(posSum, negSum);
      } else {
        out.push(bar.value);
      }
    }
    return out;
  }
  return bars.map((bar) => bar.value);
}

function summarizeBar(
  bar: BarChartPoint,
  mode: BarChartMode,
  formatValue: (value: number | null) => string,
): BarSummary {
  if (mode === 'stacked' && bar.values) {
    const hasMissing = bar.values.some((v) => v === null || !Number.isFinite(v));
    if (hasMissing) return { value: null, text: '' };
    const net = bar.values.reduce<number>((sum, v) => sum + (v ?? 0), 0);
    return { value: net, text: formatValue(net) };
  }
  if (mode === 'grouped' && bar.values) {
    const finite = bar.values.filter((v): v is number => v !== null && Number.isFinite(v));
    if (finite.length === 0) return { value: null, text: '' };
    const maxVal = Math.max(...finite);
    return { value: maxVal, text: formatValue(maxVal) };
  }
  if (bar.value === null || !Number.isFinite(bar.value)) {
    return { value: null, text: '' };
  }
  return { value: bar.value, text: formatValue(bar.value) };
}

function BarLegend({ series }: { series?: readonly string[] }) {
  if (!series || series.length < 2) return null;
  return (
    <View className="flex-row flex-wrap gap-x-4 gap-y-1">
      {series.map((name, i) => (
        <Inline key={name || String(i)} gap="snug" align="center">
          <View
            className={`size-2 rounded-full ${CHART_SERIES_BG_CLASSES[i % CHART_SERIES_BG_CLASSES.length]}`}
          />
          <Typography.Caption fit="compress">{name}</Typography.Caption>
        </Inline>
      ))}
    </View>
  );
}

function buildStaticSpoken(
  accessibilityLabel: string,
  bars: readonly BarChartPoint[],
  mode: BarChartMode,
  series: readonly string[] | undefined,
  formatValue: (value: number | null) => string,
): string {
  const details = bars.map((bar) => {
    if ((mode === 'grouped' || mode === 'stacked') && bar.values) {
      const parts = bar.values.map((v, i) =>
        [series?.[i], formatValue(v)].filter(Boolean).join(' '),
      );
      return `${bar.label}: ${parts.join(', ')}`;
    }
    return `${bar.label} ${formatValue(bar.value)}`;
  });
  return [accessibilityLabel, ...details].join(', ');
}

/**
 * Pure-display vertical bar chart by default (single, grouped, stacked, and signed zero-baseline).
 * Attaches touch/scrub gestures only when `onSelectIndex` is provided.
 */
export function BarChart({
  points,
  mode = 'single',
  series,
  color = 1,
  height = 128,
  isEmpty: empty = false,
  selectedIndex,
  onSelectIndex,
  onPreviewIndex,
  formatTick,
  formatValue: formatValueProp,
  showValues: showValuesProp,
  accessibilityLabel,
  accessibilityValueText,
  testID,
}: BarChartProps) {
  const bars = empty ? [] : points;
  const isEmpty = bars.length === 0;
  const interactive = !isEmpty && Boolean(onSelectIndex);
  const hasSegments = bars.some((bar) => Boolean(bar.segments?.length));
  const showValues = showValuesProp ?? (!hasSegments && !isEmpty);
  const formatValue =
    formatValueProp ?? ((value: number | null) => (value === null ? '—' : formatTick(value)));

  // Keep gesture stable while scrubbing and snapshot committed selection at touch-down.
  const selection = useSharedValue(selectedIndex);
  const beforeDrag = useSharedValue(selectedIndex);
  useLayoutEffect(() => {
    selection.set(selectedIndex);
  }, [selectedIndex, selection]);

  const { ref, width, onLayout } = useMeasuredWidth();
  const { fontScale } = useWindowDimensions();
  const { fontSize, lineHeight } = useResolveClassNames('text-xs');
  const em = (Number(fontSize) || 13) * fontScale;
  const labelBandHeight = showValues ? (Number(lineHeight) || 18) * fontScale + 2 : 0;

  const scaleInputs = computeScaleInputs(bars, mode);
  const {
    ticks: levels,
    ratio,
    hasNegative,
    hasPositive,
  } = sharedScale(scaleInputs, {
    includeZero: true,
  });
  const isAllZero = !isEmpty && !hasNegative && !hasPositive;
  const zeroRatio = Math.max(0, Math.min(1, ratio(0)));
  const zeroY = zeroRatio * height;
  const positiveSpace = zeroY;
  const negativeSpace = height - zeroY;
  const positiveMax = levels[0] > 0 ? levels[0] : 1;
  const negativeMin = levels[2] < 0 ? Math.abs(levels[2]) : 1;

  const pointCount = bars.length;
  const slotWidth = pointCount > 0 && width > 0 ? width / pointCount : 0;
  const summaries = bars.map((bar) => summarizeBar(bar, mode, formatValue));
  const labelIndices =
    showValues && slotWidth > 0
      ? pickBarLabelIndices(summaries, slotWidth, em, selectedIndex)
      : new Set<number>();

  const showAll =
    pointCount > 0 &&
    bars.every(
      ({ label }) =>
        (Array.from(label).reduce((size, c) => size + (c.charCodeAt(0) > 255 ? 1 : 0.65), 0) +
          0.5) *
          em <=
        slotWidth,
    );
  const showZero =
    mode === 'single'
      ? bars.some((point) => point.value === null)
      : bars.some((point) => point.values?.some((v) => v === null));

  const indexAt = (x: number) =>
    Math.max(0, Math.min(pointCount - 1, Math.floor((x / width) * pointCount)));
  const select = (x: number) => {
    onPreviewIndex?.(undefined);
    onSelectIndex?.(indexAt(x));
  };
  const gesture = useChartGesture({
    enabled: interactive && width > 0,
    onBegin: () => beforeDrag.set(selection.get()),
    onPreview: (x) => (onPreviewIndex ?? onSelectIndex)?.(indexAt(x)),
    onCancel: () =>
      onPreviewIndex ? onPreviewIndex(undefined) : onSelectIndex?.(beforeDrag.get()),
    onSelect: select,
    onRelease: onPreviewIndex ? select : undefined,
  });

  const spokenLabel = interactive
    ? accessibilityLabel
    : isEmpty
      ? accessibilityLabel
      : buildStaticSpoken(accessibilityLabel, bars, mode, series, formatValue);

  const topLabelPad = showValues ? labelBandHeight : 0;
  const bottomLabelPad = showValues && hasNegative ? labelBandHeight : 0;
  const plotBody = (
    <View
      ref={ref}
      onLayout={onLayout}
      className="flex-1"
      style={{ height: height + topLabelPad + bottomLabelPad }}
      accessible
      accessibilityRole={interactive ? 'adjustable' : 'image'}
      accessibilityLabel={spokenLabel}
      accessibilityValue={
        interactive
          ? {
              min: 0,
              max: points.length - 1,
              now: selectedIndex ?? points.length - 1,
              text: accessibilityValueText ?? '',
            }
          : undefined
      }
      accessibilityActions={
        interactive ? [{ name: 'increment' }, { name: 'decrement' }] : undefined
      }
      onAccessibilityAction={
        interactive
          ? (event) => {
              const { actionName } = event.nativeEvent;
              if (actionName !== 'increment' && actionName !== 'decrement') return;
              const next = Math.max(
                0,
                Math.min(
                  points.length - 1,
                  (selectedIndex ?? points.length - 1) + (actionName === 'increment' ? 1 : -1),
                ),
              );
              onSelectIndex?.(next);
            }
          : undefined
      }
      testID={testID}
    >
      <View
        className="absolute right-0 left-0 justify-between"
        style={{ top: topLabelPad, height }}
        pointerEvents="none"
      >
        {[0, 1, 2].map((line) => (
          <View className="border-t border-border-subtle" key={line} />
        ))}
      </View>
      {hasNegative && !isEmpty ? (
        <View
          className="absolute right-0 left-0 border-t border-border-strong"
          style={{ top: topLabelPad + zeroY }}
          pointerEvents="none"
        />
      ) : null}
      {isEmpty ? (
        <View
          className="absolute right-0 left-0 items-center justify-center"
          style={{ top: topLabelPad, height }}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <View className="h-full flex-row items-end justify-center gap-2 px-5">
            {[0.24, 0.48, 0.37, 0.74, 0.56, 0.91, 0.64].map((fraction) => (
              <View
                key={fraction}
                className="w-4 rounded-t-sm border border-dashed border-border-strong bg-secondary"
                style={{ height: height * fraction * 0.8 }}
              />
            ))}
          </View>
        </View>
      ) : null}
      <View
        className="flex-row items-stretch"
        style={{ marginTop: topLabelPad, height, gap: pointCount > 30 ? 1 : 3 }}
        pointerEvents="none"
      >
        {bars.map((point, index) => {
          const isSelected = selectedIndex === index;
          const dimUnselected = selectedIndex !== undefined && !isSelected && !hasSegments;
          const opacityClass = dimUnselected ? 'opacity-65' : 'opacity-100';
          const summary = summaries[index];
          const showLabel = labelIndices.has(index) && summary.text.length > 0;
          const labelValue = summary.value ?? 0;

          if (mode === 'grouped' && point.values) {
            const groupPosMax = Math.max(
              0,
              ...point.values.filter((v): v is number => v !== null && Number.isFinite(v) && v > 0),
            );
            const topBarHeight = (groupPosMax / positiveMax) * positiveSpace;
            return (
              <View className={`h-full min-w-0 flex-1 ${opacityClass}`} key={point.key}>
                <View className="h-full flex-row items-stretch gap-0.5">
                  {point.values.map((v, sIdx) => {
                    const bg = CHART_SERIES_BG_CLASSES[sIdx % CHART_SERIES_BG_CLASSES.length];
                    const isPos = v !== null && Number.isFinite(v) && v > 0;
                    const isNeg = v !== null && Number.isFinite(v) && v < 0;
                    const posH = isPos ? (v / positiveMax) * positiveSpace : 0;
                    const negH = isNeg ? (Math.abs(v) / negativeMin) * negativeSpace : 0;
                    return (
                      <View key={series?.[sIdx] ?? String(sIdx)} className="h-full min-w-0 flex-1">
                        <View className="justify-end" style={{ height: positiveSpace }}>
                          {v === 0 && showZero ? (
                            <View className={`h-0.5 rounded-full ${bg}`} />
                          ) : null}
                          {posH > 0 ? (
                            <View className={`rounded-t ${bg}`} style={{ height: posH }} />
                          ) : null}
                        </View>
                        {negativeSpace > 0 ? (
                          <View className="justify-start" style={{ height: negativeSpace }}>
                            {negH > 0 ? (
                              <View className={`rounded-b ${bg}`} style={{ height: negH }} />
                            ) : null}
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </View>
                {showLabel ? (
                  <View
                    className="absolute right-0 left-0 items-center"
                    style={{ top: zeroY - topBarHeight - labelBandHeight }}
                  >
                    <Typography.Caption
                      align="center"
                      tone={isSelected ? 'default' : 'muted'}
                      emphasis={isSelected ? 'medium' : undefined}
                      format="numeric"
                      numberOfLines={1}
                    >
                      {summary.text}
                    </Typography.Caption>
                  </View>
                ) : null}
              </View>
            );
          }

          if (mode === 'stacked' && point.values) {
            const posItems: { sIdx: number; value: number }[] = [];
            const negItems: { sIdx: number; value: number }[] = [];
            let posTotal = 0;
            let negTotal = 0;
            point.values.forEach((v, sIdx) => {
              if (v === null || !Number.isFinite(v)) return;
              if (v > 0) {
                posItems.push({ sIdx, value: v });
                posTotal += v;
              } else if (v < 0) {
                negItems.push({ sIdx, value: Math.abs(v) });
                negTotal += Math.abs(v);
              }
            });
            const posH = (posTotal / positiveMax) * positiveSpace;
            const negH = (negTotal / negativeMin) * negativeSpace;
            const hasExplicitZero = point.values.some((v) => v === 0);
            return (
              <View className={`h-full min-w-0 flex-1 ${opacityClass}`} key={point.key}>
                <View className="justify-end" style={{ height: positiveSpace }}>
                  {posTotal === 0 && hasExplicitZero && showZero ? (
                    <View className={`h-0.5 rounded-full ${CHART_SERIES_BG_CLASSES[0]}`} />
                  ) : null}
                  {posH > 0 ? (
                    <View className="overflow-hidden rounded-t" style={{ height: posH }}>
                      {posItems.toReversed().map(({ sIdx, value }) => (
                        <View
                          key={series?.[sIdx] ?? String(sIdx)}
                          className={CHART_SERIES_BG_CLASSES[sIdx % CHART_SERIES_BG_CLASSES.length]}
                          style={{ flex: value / posTotal }}
                        />
                      ))}
                    </View>
                  ) : null}
                </View>
                {negativeSpace > 0 ? (
                  <View className="justify-start" style={{ height: negativeSpace }}>
                    {negH > 0 ? (
                      <View className="overflow-hidden rounded-b" style={{ height: negH }}>
                        {negItems.map(({ sIdx, value }) => (
                          <View
                            key={series?.[sIdx] ?? String(sIdx)}
                            className={
                              CHART_SERIES_BG_CLASSES[sIdx % CHART_SERIES_BG_CLASSES.length]
                            }
                            style={{ flex: value / negTotal }}
                          />
                        ))}
                      </View>
                    ) : null}
                  </View>
                ) : null}
                {showLabel ? (
                  <View
                    className="absolute right-0 left-0 items-center"
                    style={
                      labelValue < 0
                        ? { top: zeroY + negH + 2 }
                        : { top: zeroY - posH - labelBandHeight }
                    }
                  >
                    <Typography.Caption
                      align="center"
                      tone={isSelected ? 'default' : 'muted'}
                      emphasis={isSelected ? 'medium' : undefined}
                      format="numeric"
                      numberOfLines={1}
                    >
                      {summary.text}
                    </Typography.Caption>
                  </View>
                ) : null}
              </View>
            );
          }

          // Single-series bar (including legacy stacked `segments` used by AI Usage).
          // Yoga leaves unused space when the sum of flex weights is below one.
          const total = point.segments?.reduce((sum, segment) => sum + segment.value, 0) || 1;
          const value = point.value;
          const isNegative = value !== null && Number.isFinite(value) && value < 0;
          const posH =
            value !== null && Number.isFinite(value) && value > 0
              ? (value / positiveMax) * positiveSpace
              : 0;
          const negH =
            value !== null && Number.isFinite(value) && value < 0
              ? (Math.abs(value) / negativeMin) * negativeSpace
              : 0;
          const barBg = point.segments?.length ? '' : barColors[color];
          return (
            <View className={`h-full min-w-0 flex-1 ${opacityClass}`} key={point.key}>
              <View className="justify-end" style={{ height: positiveSpace }}>
                {point.value === 0 && showZero ? (
                  <View className={`h-0.5 rounded-full ${barColors[color]}`} />
                ) : null}
                {posH > 0 ? (
                  <View className={`overflow-hidden rounded-t ${barBg}`} style={{ height: posH }}>
                    {point.segments?.map(({ color: segColor, value: segValue }) => (
                      <View
                        key={segColor}
                        className={barColors[segColor]}
                        style={{ flex: segValue / total }}
                      />
                    ))}
                  </View>
                ) : null}
              </View>
              {negativeSpace > 0 ? (
                <View className="justify-start" style={{ height: negativeSpace }}>
                  {negH > 0 ? (
                    <View
                      className={`overflow-hidden rounded-b ${barBg}`}
                      style={{ height: negH }}
                    />
                  ) : null}
                </View>
              ) : null}
              {showLabel ? (
                <View
                  className="absolute right-0 left-0 items-center"
                  style={
                    isNegative ? { top: zeroY + negH + 2 } : { top: zeroY - posH - labelBandHeight }
                  }
                >
                  <Typography.Caption
                    align="center"
                    tone={isSelected ? 'default' : 'muted'}
                    emphasis={isSelected ? 'medium' : undefined}
                    format="numeric"
                    numberOfLines={1}
                  >
                    {summary.text}
                  </Typography.Caption>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );

  return (
    <View className="gap-2">
      <BarLegend series={series} />
      <View className="flex-row gap-2">
        {interactive ? <GestureDetector gesture={gesture}>{plotBody}</GestureDetector> : plotBody}
        <View className="justify-between" style={{ marginTop: topLabelPad, height }}>
          {levels.map((level, i) => (
            <Text className="text-muted-foreground text-xs tabular-nums" key={levelKeys[i]}>
              {isAllZero && level !== 0 ? '' : formatTick(level)}
            </Text>
          ))}
        </View>
      </View>
      {showAll ? (
        <View className="flex-row" style={{ width }}>
          {bars.map((point, index) => (
            <Text
              className={`flex-1 text-center text-xs ${
                selectedIndex === index ? 'font-semibold text-foreground' : 'text-muted-foreground'
              }`}
              key={point.key}
              numberOfLines={1}
            >
              {point.label}
            </Text>
          ))}
        </View>
      ) : (
        <View className="flex-row justify-between gap-2" style={width ? { width } : undefined}>
          {[
            points[0],
            points.length > 2 ? points[Math.floor(points.length / 2)] : undefined,
            points.length > 1 ? points.at(-1) : undefined,
          ].map((point) =>
            point ? (
              <Text
                className="shrink text-muted-foreground text-xs"
                numberOfLines={1}
                key={point.key}
              >
                {point.label}
              </Text>
            ) : null,
          )}
        </View>
      )}
    </View>
  );
}
