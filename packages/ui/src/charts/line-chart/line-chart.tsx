import { Fragment } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import { useResolveClassNames } from 'uniwind';

import { Typography } from '../../components/typography';
import { ContentStack, Inline } from '../../layout/content-stack';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { useThemeColor } from '../../utils/use-theme-color';
import { ChartEmpty, ChartSingleValue } from '../shared/chart-empty';
import { pickMultiSeriesKeyPoints } from '../shared/key-points';
import { CHART_LINE_PATTERNS, CHART_TOKENS } from '../shared/palette';
import { type ChartSample, lineSegments, measureAxis, sharedScale } from '../shared/scale';

export type LineSample = ChartSample;

export type LineChartProps = {
  accessibilityLabel: string;
  points: readonly LineSample[];
  series: readonly string[];
  formatTick?: (value: number) => string;
  formatValue?: (value: number | null) => string;
  height?: number;
  showKeyValues?: boolean;
  emptyLabel?: string;
  /** Optional fixed scale override so separate charts share one vertical scale. */
  range?: readonly [number, number];
  testID?: string;
};

const levelKeys = ['high', 'middle', 'low'];
const defaultFormat = (value: number | null) => (value === null ? '—' : String(value));

/** Strictly pure-display shared-scale line chart with global key-point value labels. */
export function LineChart({
  accessibilityLabel,
  series,
  points,
  formatTick = String,
  formatValue = defaultFormat,
  height = 144,
  showKeyValues = true,
  emptyLabel,
  range,
  testID,
}: LineChartProps) {
  const [c0, c1, c2, guide, baselineColor, background] = useThemeColor([
    CHART_TOKENS[0],
    CHART_TOKENS[1],
    CHART_TOKENS[2],
    'border',
    'muted-foreground',
    'background',
  ]);
  const colors = [c0, c1, c2];
  const { width, onLayout } = useLayoutWidth();
  const { fontScale } = useWindowDimensions();
  const caption = useResolveClassNames('text-xs');
  const em = (Number(caption.fontSize) || 13) * fontScale;
  const lineHeight = (Number(caption.lineHeight) || 18) * fontScale;

  if (!series.length || series.length > 3) return null;

  const hasAnyFinite = points.some((p) =>
    series.some((_, i) => {
      const v = p.values[i];
      return v !== null && v !== undefined && Number.isFinite(v);
    }),
  );

  if (points.length === 0 || !hasAnyFinite) {
    return <ChartEmpty label={emptyLabel ?? accessibilityLabel} variant="line" />;
  }

  if (points.length === 1) {
    const singleValues = series
      .map((name, i) => [name, formatValue(points[0].values[i] ?? null)].filter(Boolean).join(' '))
      .join(' · ');
    return (
      <ChartSingleValue title={accessibilityLabel} label={points[0].label} value={singleValues} />
    );
  }

  const allValues = points.flatMap((p) => p.values.slice(0, series.length));
  const {
    ticks: levels,
    ratio,
    hasNegative,
    hasPositive,
  } = sharedScale(allValues, {
    includeZero: true,
    range,
  });
  const topPad = showKeyValues ? lineHeight + 6 : lineHeight / 2;
  const y = (n: number) => topPad + height * ratio(n);
  const baseline = y(0);
  const axis = measureAxis(points, width, em);
  const keyLabels =
    showKeyValues && width > 0
      ? pickMultiSeriesKeyPoints(points, series.length, formatValue, axis.xs, width, em)
      : [];
  const keyDotSet = new Set(keyLabels.map((item) => `${item.seriesIndex}:${item.index}`));

  const spoken = [
    accessibilityLabel,
    ...points.map((point) => {
      const vals = series
        .map((name, i) => [name, formatValue(point.values[i] ?? null)].filter(Boolean).join(' '))
        .join(', ');
      return `${point.label}: ${vals}`;
    }),
  ].join('; ');

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={spoken} testID={testID}>
      <ContentStack gap="compact">
        {series.length > 1 && series.some(Boolean) ? (
          <View className="flex-row flex-wrap gap-x-4 gap-y-1">
            {series.map((name, i) =>
              name ? (
                <Inline key={name} gap="snug" align="center">
                  <Svg width={18} height={6} accessible={false}>
                    <Line
                      x1={0}
                      x2={18}
                      y1={3}
                      y2={3}
                      stroke={colors[i]}
                      strokeWidth={2.5}
                      strokeDasharray={CHART_LINE_PATTERNS[i]}
                    />
                  </Svg>
                  <Typography.Caption fit="compress">{name}</Typography.Caption>
                </Inline>
              ) : null,
            )}
          </View>
        ) : null}
        <Inline align="start" gap="tight">
          <View
            className="items-end justify-between"
            style={{ height: height + lineHeight, marginTop: topPad - lineHeight / 2 }}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          >
            {levels.map((n, i) => (
              <Typography.Caption key={levelKeys[i]} format="numeric">
                {formatTick(n)}
              </Typography.Caption>
            ))}
          </View>
          <View
            onLayout={onLayout}
            className="min-w-0 flex-1"
            style={{ height: topPad + height + lineHeight * 1.5 }}
          >
            {width > 0 ? (
              <>
                <Svg width={width} height={topPad + height + lineHeight / 2} pointerEvents="none">
                  {levels.map((level, i) => (
                    <Line
                      key={levelKeys[i]}
                      x1={0}
                      x2={width}
                      y1={y(level)}
                      y2={y(level)}
                      stroke={guide}
                      strokeWidth={1}
                    />
                  ))}
                  {hasNegative && hasPositive ? (
                    <Line
                      x1={0}
                      x2={width}
                      y1={baseline}
                      y2={baseline}
                      stroke={baselineColor}
                      strokeWidth={1}
                    />
                  ) : null}
                  {series.map((name, i) => (
                    <Fragment key={name || String(i)}>
                      {lineSegments(points, i, axis.xs, y).map((path) => (
                        <Fragment key={path[0].key}>
                          {path.length > 1 ? (
                            <Polyline
                              points={path.map(({ x, y: py }) => `${x},${py}`).join(' ')}
                              fill="none"
                              stroke={colors[i]}
                              strokeDasharray={CHART_LINE_PATTERNS[i]}
                              strokeWidth={2.5}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          ) : null}
                          {path
                            .filter((pt) => path.length === 1 || keyDotSet.has(`${i}:${pt.index}`))
                            .map((pt) => (
                              <Circle
                                key={pt.key}
                                cx={pt.x}
                                cy={pt.y}
                                r={3.5}
                                fill={colors[i]}
                                stroke={background}
                                strokeWidth={1.5}
                              />
                            ))}
                        </Fragment>
                      ))}
                    </Fragment>
                  ))}
                </Svg>
                {keyLabels.map((item) => (
                  <View
                    key={`val-${item.seriesIndex}-${points[item.index].key}`}
                    pointerEvents="none"
                    className="absolute items-center"
                    style={{
                      left: item.left,
                      width: item.width,
                      top: item.placeBelow
                        ? y(item.value) + 6
                        : Math.max(0, y(item.value) - lineHeight - 6),
                    }}
                  >
                    <View className="rounded bg-card px-1">
                      <Typography.Caption
                        align="center"
                        tone="default"
                        emphasis="medium"
                        numberOfLines={1}
                        format="numeric"
                      >
                        {item.text}
                      </Typography.Caption>
                    </View>
                  </View>
                ))}
                {axis.ticks.map(({ index: i, left, width: tickWidth }) => (
                  <View
                    key={points[i].key}
                    pointerEvents="none"
                    className="absolute bottom-0"
                    style={{ left, width: tickWidth }}
                  >
                    <Typography.Caption
                      align="center"
                      tone="muted"
                      numberOfLines={1}
                      format="numeric"
                    >
                      {points[i].tick ?? points[i].label}
                    </Typography.Caption>
                  </View>
                ))}
              </>
            ) : null}
          </View>
        </Inline>
      </ContentStack>
    </View>
  );
}
