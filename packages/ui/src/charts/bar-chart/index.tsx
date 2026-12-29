import { Text, useWindowDimensions, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { Typography } from '../../components/typography';
import { ChartEmpty } from '../shared/chart-empty';
import { pickBarLabelIndices } from '../shared/key-points';
import { barColors, type ChartSeries } from '../shared/palette';
import { sharedScale, type ChartSample } from '../shared/scale';
import { useMeasuredWidth } from '../shared/use-measured-width';

export type BarChartPoint = {
  key: string;
  label: string;
  /** Positive or negative value. Null distinguishes a missing measurement from zero. */
  value: number | null;
  /** Optional stacked segments rendered top to bottom (used by AI Usage). */
  segments?: readonly { color: ChartSeries; value: number }[];
};

type DisplayProps = {
  height?: number;
  isEmpty?: boolean;
  formatTick?: (value: number) => string;
  formatValue?: (value: number | null) => string;
  accessibilityLabel: string;
  testID?: string;
};

type SingleBars = {
  mode?: 'single';
  points: readonly BarChartPoint[];
  color?: ChartSeries;
  /** Defaults to `true` for plain bars (omits redundant Y-axis) and `false` for stacked segments. */
  showValues?: boolean;
  /** Emphasize peak positive bar with full contrast and soften others. Defaults to `true` for plain bars. */
  highlightPeak?: boolean;
};

type SeriesBars = {
  mode: 'grouped' | 'stacked';
  series: readonly string[];
  points: readonly ChartSample[];
};

export type BarChartProps = DisplayProps & (SingleBars | SeriesBars);

const MAX_BAR_WIDTH = 24;
const levelKeys = ['high', 'middle', 'low'];
const seriesColors = [4, 3, 1] as const;

function seriesBars({ points, series, mode }: SeriesBars): BarChartPoint[] {
  if (series.length < 2 || series.length > seriesColors.length) return [];
  const bars: BarChartPoint[] = [];
  for (const { key, label, values } of points) {
    if (values.length !== series.length) return [];
    if (mode === 'grouped') {
      bars.push({ key, label, value: null });
      continue;
    }
    // A missing component does not contribute a fictitious zero to a total.
    if (values.includes(null)) {
      bars.push({ key, label, value: null });
      continue;
    }
    const segments = values.map((value, i) => ({ value: value ?? 0, color: seriesColors[i] }));
    const total = segments.reduce((sum, part) => sum + part.value, 0);
    if (!Number.isFinite(total) || segments.some((part) => part.value < 0)) return [];
    bars.push({ key, label, value: total, segments });
  }
  return bars;
}

function BarGroup({
  values,
  ratio,
  zeroY,
  height,
}: {
  values: ChartSample['values'];
  ratio: (value: number) => number;
  zeroY: number;
  height: number;
}) {
  return (
    <View className="min-w-0 flex-1 flex-row justify-center gap-0.5">
      {values.map((value, index) => {
        const color = seriesColors[index];
        const y = value !== null && Number.isFinite(value) ? ratio(value) * height : null;
        return (
          <View key={color} className="min-w-0 flex-1" style={{ maxWidth: MAX_BAR_WIDTH }}>
            {y === null ? null : (
              <View
                className={`absolute right-0 left-0 ${y > zeroY ? 'rounded-b' : 'rounded-t'} ${barColors[color]}`}
                style={{
                  top: value === 0 ? Math.min(zeroY, height - 2) : Math.min(y, zeroY),
                  height: value === 0 ? 2 : Math.abs(zeroY - y),
                }}
              />
            )}
          </View>
        );
      })}
    </View>
  );
}

/** Pure-display mobile vertical bar chart with peak emphasis and direct value labels. */
export function BarChart(props: BarChartProps) {
  const {
    height = 128,
    isEmpty: empty = false,
    formatTick = String,
    formatValue: formatValueProp,
    accessibilityLabel,
    testID,
  } = props;
  const multi = 'series' in props ? props : undefined;
  const grouped = multi?.mode === 'grouped' ? multi : undefined;
  const single = 'series' in props ? undefined : props;
  const color = single?.color ?? 4;
  const bars = empty ? [] : 'series' in props ? seriesBars(props) : props.points;
  const isEmpty = bars.length === 0;
  const hasSegments = !!multi || bars.some((bar) => Boolean(bar.segments?.length));
  const showValues = single?.showValues ?? (!hasSegments && !isEmpty);
  const highlightPeak = single?.highlightPeak ?? (!hasSegments && !isEmpty);
  const showYAxis = !showValues && !isEmpty;
  const formatValue =
    formatValueProp ?? ((value: number | null) => (value === null ? '—' : formatTick(value)));

  const { ref, width, onLayout } = useMeasuredWidth();
  const { fontScale } = useWindowDimensions();
  const { fontSize, lineHeight } = useResolveClassNames('text-xs');
  const em = (Number(fontSize) || 13) * fontScale;
  const labelBandHeight = showValues ? (Number(lineHeight) || 18) * fontScale + 4 : 0;

  if (isEmpty) {
    return (
      <View ref={ref} onLayout={onLayout} testID={testID}>
        <ChartEmpty label={accessibilityLabel} variant="bar" />
      </View>
    );
  }

  const {
    ticks: levels,
    ratio,
    hasNegative,
    hasPositive,
  } = sharedScale(
    grouped ? grouped.points.flatMap((point) => point.values) : bars.map((bar) => bar.value),
    { includeZero: true },
  );
  const isAllZero = !hasNegative && !hasPositive;
  const zeroY = Math.max(0, Math.min(1, ratio(0))) * height;
  const positiveSpace = zeroY;
  const negativeSpace = height - zeroY;
  const positiveMax = levels[0] > 0 ? levels[0] : 1;
  const negativeMin = levels[2] < 0 ? Math.abs(levels[2]) : 1;

  let peakValue = 0;
  let peakIndex = -1;
  if (highlightPeak) {
    for (let i = 0; i < bars.length; i += 1) {
      const v = bars[i].value;
      if (v !== null && Number.isFinite(v) && v > peakValue) {
        peakValue = v;
        peakIndex = i;
      }
    }
  }

  const gap = bars.length > 24 ? 1 : 4;
  const slotWidth = Math.max(0, (width - gap * (bars.length - 1)) / bars.length);
  const labelWidth = showYAxis && width > 0 ? { width, alignSelf: 'flex-end' as const } : undefined;
  const summaries = bars.map((bar) => ({
    value: bar.value,
    text: bar.value !== null && Number.isFinite(bar.value) ? formatValue(bar.value) : '',
  }));
  const labelIndices =
    showValues && slotWidth > 0 ? pickBarLabelIndices(summaries, slotWidth, em) : new Set<number>();

  const showAllLabels =
    slotWidth > 0 &&
    bars.every(
      ({ label }) =>
        (Array.from(label).reduce((size, c) => size + (c.charCodeAt(0) > 255 ? 1 : 0.65), 0) +
          0.5) *
          em <=
        slotWidth,
    );
  const showZeroHairline = bars.some((point) => point.value === null);
  const topPad = showValues ? labelBandHeight : 0;
  const bottomPad = showValues && hasNegative ? labelBandHeight : 0;
  const spoken = [
    accessibilityLabel,
    ...bars.map((bar, index) => {
      const detail = multi
        ? multi.series
            .map((name, i) => name + ' ' + formatValue(multi.points[index].values[i]))
            .join(', ')
        : formatValue(bar.value);
      return bar.label + ' ' + detail;
    }),
  ].join(', ');

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={spoken}
      className="gap-2"
      testID={testID}
    >
      {multi ? (
        <View className="flex-row flex-wrap gap-x-4 gap-y-1">
          {multi.series.map((name, i) => (
            <View key={name} className="max-w-full flex-row items-center gap-1.5">
              <View className={`size-2.5 rounded-sm ${barColors[seriesColors[i]]}`} />
              <Typography.Caption fit="compress">{name}</Typography.Caption>
            </View>
          ))}
        </View>
      ) : null}
      <View className="flex-row gap-2">
        {showYAxis ? (
          <View className="items-end justify-between" style={{ marginTop: topPad, height }}>
            {levels.map((level, i) => (
              <Text className="text-muted-foreground text-xs tabular-nums" key={levelKeys[i]}>
                {isAllZero && level !== 0 ? '' : formatTick(level)}
              </Text>
            ))}
          </View>
        ) : null}
        <View
          ref={ref}
          onLayout={onLayout}
          className="min-w-0 flex-1"
          style={{ height: height + topPad + bottomPad }}
        >
          <View
            className="absolute right-0 left-0 justify-between"
            style={{ top: topPad, height }}
            pointerEvents="none"
          >
            {[0, 1, 2].map((line) => (
              <View className="border-t border-border-subtle" key={line} />
            ))}
          </View>
          {hasNegative ? (
            <View
              className="absolute right-0 left-0 border-t border-border-strong"
              style={{ top: topPad + zeroY }}
              pointerEvents="none"
            />
          ) : null}
          <View
            className="flex-row items-stretch"
            style={{ marginTop: topPad, height, gap }}
            pointerEvents="none"
          >
            {bars.map((point, index) => {
              if (grouped) {
                return (
                  <BarGroup
                    key={point.key}
                    values={grouped.points[index].values}
                    ratio={ratio}
                    zeroY={zeroY}
                    height={height}
                  />
                );
              }
              const value = point.value;
              const isPeak = index === peakIndex;
              const barOpacity = highlightPeak && peakIndex >= 0 && !isPeak ? 'opacity-45' : '';
              const isNeg = value !== null && Number.isFinite(value) && value < 0;
              const posH =
                value !== null && Number.isFinite(value) && value > 0
                  ? (value / positiveMax) * positiveSpace
                  : 0;
              const negH = isNeg ? (Math.abs(value) / negativeMin) * negativeSpace : 0;
              const total = point.segments?.reduce((sum, segment) => sum + segment.value, 0) || 1;
              const barBg = point.segments?.length ? '' : barColors[color];
              const summary = summaries[index];
              const showLabel = labelIndices.has(index) && summary.text.length > 0;
              return (
                <View className="h-full min-w-0 flex-1 items-center" key={point.key}>
                  <View
                    className={`w-full justify-end ${barOpacity}`}
                    style={{ maxWidth: MAX_BAR_WIDTH, height: positiveSpace }}
                  >
                    {value === 0 && showZeroHairline ? (
                      <View className={`h-0.5 rounded-full ${barColors[color]}`} />
                    ) : null}
                    {posH > 0 ? (
                      <View
                        className={`overflow-hidden rounded-t ${barBg}`}
                        style={{ height: posH }}
                      >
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
                    <View
                      className={`w-full justify-start ${barOpacity}`}
                      style={{ maxWidth: MAX_BAR_WIDTH, height: negativeSpace }}
                    >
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
                        isNeg ? { top: zeroY + negH + 2 } : { top: zeroY - posH - labelBandHeight }
                      }
                    >
                      <Typography.Caption
                        align="center"
                        tone={isPeak ? 'default' : 'muted'}
                        emphasis={isPeak ? 'medium' : undefined}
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
      </View>
      {showAllLabels ? (
        <View className="flex-row" style={{ ...labelWidth, gap }}>
          {bars.map((point, index) => (
            <Text
              className={`flex-1 text-center text-xs ${
                index === peakIndex ? 'font-semibold text-foreground' : 'text-muted-foreground'
              }`}
              key={point.key}
              numberOfLines={1}
            >
              {point.label}
            </Text>
          ))}
        </View>
      ) : (
        <View className="flex-row justify-between gap-2" style={labelWidth}>
          {[
            bars[0],
            bars.length > 2 ? bars[Math.floor(bars.length / 2)] : undefined,
            bars.length > 1 ? bars.at(-1) : undefined,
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
