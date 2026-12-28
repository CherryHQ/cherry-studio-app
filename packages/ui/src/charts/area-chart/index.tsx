import { Fragment, useId } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Polygon, Polyline, Stop } from 'react-native-svg';
import { useResolveClassNames } from 'uniwind';

import { Typography } from '../../components/typography';
import { Inline } from '../../layout/content-stack';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { useThemeColor } from '../../utils/use-theme-color';
import { ChartEmpty, ChartSingleValue } from '../shared/chart-empty';
import { pickMultiSeriesKeyPoints } from '../shared/key-points';
import { type ChartToken } from '../shared/palette';
import { lineSegments, measureAxis, sharedScale } from '../shared/scale';

export type AreaChartPoint = {
  key: string;
  label: string;
  tick?: string;
  /** Elapsed time in ms when the caller has real dates/times. Otherwise uses ordinal spacing. */
  at?: number;
  value: number | null;
};

export type AreaChartProps = {
  accessibilityLabel: string;
  points: readonly AreaChartPoint[];
  formatTick?: (value: number) => string;
  formatValue?: (value: number | null) => string;
  color?: ChartToken;
  height?: number;
  showKeyValues?: boolean;
  emptyLabel?: string;
  testID?: string;
};

const levelKeys = ['high', 'middle', 'low'];
const defaultFormat = (value: number | null) => (value === null ? '—' : String(value));

/** Strictly pure-display single-series area chart with gradient fill and key-point value labels. */
export function AreaChart({
  accessibilityLabel,
  points,
  formatTick = String,
  formatValue = defaultFormat,
  color = 'chart-4',
  height = 144,
  showKeyValues = true,
  emptyLabel,
  testID,
}: AreaChartProps) {
  const gradientId = `area-${useId().replaceAll(':', '')}`;
  const [strokeColor, guide, baselineColor, background] = useThemeColor([
    color,
    'border',
    'muted-foreground',
    'background',
  ]);
  const { width, onLayout } = useLayoutWidth();
  const { fontScale } = useWindowDimensions();
  const caption = useResolveClassNames('text-xs');
  const em = (Number(caption.fontSize) || 13) * fontScale;
  const lineHeight = (Number(caption.lineHeight) || 18) * fontScale;

  const finitePoints = points.filter((p) => p.value !== null && Number.isFinite(p.value));
  if (points.length === 0 || finitePoints.length === 0) {
    return <ChartEmpty label={emptyLabel ?? accessibilityLabel} variant="line" />;
  }
  if (points.length === 1) {
    return (
      <ChartSingleValue
        title={accessibilityLabel}
        label={points[0].label}
        value={formatValue(points[0].value)}
      />
    );
  }

  const samples = points.map((p) => ({
    key: p.key,
    label: p.label,
    tick: p.tick,
    at: p.at,
    values: [p.value],
  }));
  const {
    ticks: levels,
    ratio,
    hasNegative,
    hasPositive,
  } = sharedScale(
    points.map((p) => p.value),
    { includeZero: true },
  );
  const topPad = showKeyValues ? lineHeight + 6 : lineHeight / 2;
  const y = (n: number) => topPad + height * ratio(n);
  const baseline = y(0);
  const axis = measureAxis(points, width, em);
  const keyLabels =
    showKeyValues && width > 0
      ? pickMultiSeriesKeyPoints(samples, 1, formatValue, axis.xs, width, em)
      : [];
  const keyIndexSet = new Set(keyLabels.map((item) => item.index));

  const spoken = [
    accessibilityLabel,
    ...points.map((p) => `${p.label} ${formatValue(p.value)}`),
  ].join(', ');

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={spoken} testID={testID}>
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
                <Defs>
                  <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor={strokeColor} stopOpacity={0.2} />
                    <Stop offset="1" stopColor={strokeColor} stopOpacity={0} />
                  </LinearGradient>
                </Defs>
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
                {lineSegments(samples, 0, axis.xs, y).map((path) => {
                  const coordinates = path.map(({ x, y: py }) => `${x},${py}`).join(' ');
                  return (
                    <Fragment key={path[0].key}>
                      {path.length > 1 ? (
                        <Polygon
                          points={`${path[0].x},${baseline} ${coordinates} ${path[path.length - 1].x},${baseline}`}
                          fill={`url(#${gradientId})`}
                        />
                      ) : null}
                      {path.length > 1 ? (
                        <Polyline
                          points={coordinates}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth={2.5}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      ) : null}
                      {path
                        .filter((pt) => path.length === 1 || keyIndexSet.has(pt.index))
                        .map((pt) => (
                          <Circle
                            key={pt.key}
                            cx={pt.x}
                            cy={pt.y}
                            r={3.5}
                            fill={strokeColor}
                            stroke={background}
                            strokeWidth={1.5}
                          />
                        ))}
                    </Fragment>
                  );
                })}
              </Svg>
              {keyLabels.map((item) => (
                <View
                  key={`val-${points[item.index].key}`}
                  pointerEvents="none"
                  className="absolute items-center"
                  style={{
                    left: item.left,
                    width: item.width,
                    top: Math.max(0, y(item.value) - lineHeight - 6),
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
    </View>
  );
}
