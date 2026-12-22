import { Fragment, useId, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, Defs, Line, LinearGradient, Polygon, Polyline, Stop } from 'react-native-svg';
import { useResolveClassNames } from 'uniwind';

import { Typography } from '../../components/typography';
import { ContentStack, Inline } from '../../layout/content-stack';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { useThemeColor } from '../../utils/use-theme-color';
import { ChartEmpty, ChartSingleValue } from '../shared/chart-empty';
import { pickLineKeyPoints } from '../shared/key-points';
import { CHART_LINE_PATTERNS, CHART_SERIES_TOKENS } from '../shared/palette';
import { type ChartSample, lineSegments, measureAxis, sharedScale } from '../shared/scale';
import { useChartGesture } from '../shared/use-chart-gesture';
import { SparklineChart } from '../sparkline-chart';

export type LineSample = ChartSample;

export type LineChartProps = {
  accessibilityLabel: string;
  points: readonly LineSample[];
  series: readonly string[];
  mode?: 'line' | 'area' | 'compact';
  /** Optional controlled selection. Omit for strictly pure-display rendering with no gestures. */
  selectedIndex?: number;
  onSelectIndex?: (index: number) => void;
  formatTick: (value: number) => string;
  formatValue: (value: number | null) => string;
  showKeyValues?: boolean;
  emptyLabel?: string;
  /** Optional fixed scale override so separate charts or toggled series share one vertical scale. */
  range?: readonly [number, number];
  testID?: string;
};

const levelKeys = ['high', 'middle', 'low'];

/** Shared-scale line chart. Pure display by default; interactive only when `onSelectIndex` is provided. */
export function LineChart({
  accessibilityLabel,
  series,
  points,
  mode = 'line',
  selectedIndex,
  onSelectIndex,
  formatValue,
  formatTick,
  showKeyValues = true,
  emptyLabel,
  range,
  testID,
}: LineChartProps) {
  if (!series.length || series.length > 3) return null;

  if (mode === 'compact') {
    return (
      <SparklineChart
        accessibilityLabel={accessibilityLabel}
        values={points.map((point) => point.values[0] ?? null)}
        formatValue={formatValue}
        emptyLabel={emptyLabel}
        testID={testID}
      />
    );
  }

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

  if (onSelectIndex) {
    return (
      <InteractiveLineChart
        accessibilityLabel={accessibilityLabel}
        series={series}
        points={points}
        mode={mode}
        selectedIndex={selectedIndex ?? points.length - 1}
        onSelectIndex={onSelectIndex}
        formatValue={formatValue}
        formatTick={formatTick}
        showKeyValues={showKeyValues}
        range={range}
        testID={testID}
      />
    );
  }

  return (
    <StaticLineChart
      accessibilityLabel={accessibilityLabel}
      series={series}
      points={points}
      mode={mode}
      formatValue={formatValue}
      formatTick={formatTick}
      showKeyValues={showKeyValues}
      range={range}
      testID={testID}
    />
  );
}

function LineLegend({ series, colors }: { series: readonly string[]; colors: readonly string[] }) {
  if (!series.some(Boolean)) return null;
  return (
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
  );
}

function StaticLineChart({
  accessibilityLabel,
  series,
  points,
  mode,
  formatValue,
  formatTick,
  showKeyValues,
  range,
  testID,
}: {
  accessibilityLabel: string;
  series: readonly string[];
  points: readonly LineSample[];
  mode: 'line' | 'area';
  formatValue: (value: number | null) => string;
  formatTick: (value: number) => string;
  showKeyValues: boolean;
  range?: readonly [number, number];
  testID?: string;
}) {
  const gradientPrefix = `line-area-${useId().replaceAll(':', '')}`;
  const [c0, c1, c2, guide, baselineColor, background] = useThemeColor([
    ...CHART_SERIES_TOKENS,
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
  const height = 144;
  const topPad = showKeyValues ? lineHeight + 6 : lineHeight / 2;
  const y = (n: number) => topPad + height * ratio(n);
  const baseline = y(0);
  const axis = measureAxis(points, width, em);

  const primaryValues = points.map((p) => p.values[0] ?? null);
  const primaryTexts = primaryValues.map((v) => formatValue(v));
  const keyLabels =
    showKeyValues && width > 0
      ? pickLineKeyPoints(primaryValues, primaryTexts, axis.xs, width, em)
      : [];
  const keyIndexSet = new Set(keyLabels.map((item) => item.index));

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
        {series.length > 1 ? <LineLegend series={series} colors={colors} /> : null}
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
                  {mode === 'area' ? (
                    <Defs>
                      {series.map((name, i) => (
                        <LinearGradient
                          key={name || String(i)}
                          id={`${gradientPrefix}-${i}`}
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <Stop offset="0" stopColor={colors[i]} stopOpacity={0.2} />
                          <Stop offset="1" stopColor={colors[i]} stopOpacity={0} />
                        </LinearGradient>
                      ))}
                    </Defs>
                  ) : null}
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
                      {lineSegments(points, i, axis.xs, y).map((path) => {
                        const coordinates = path.map(({ x, y: py }) => `${x},${py}`).join(' ');
                        return (
                          <Fragment key={path[0].key}>
                            {mode === 'area' && path.length > 1 ? (
                              <Polygon
                                points={`${path[0].x},${baseline} ${coordinates} ${path[path.length - 1].x},${baseline}`}
                                fill={`url(#${gradientPrefix}-${i})`}
                              />
                            ) : null}
                            {path.length > 1 ? (
                              <Polyline
                                points={coordinates}
                                fill="none"
                                stroke={colors[i]}
                                strokeDasharray={CHART_LINE_PATTERNS[i]}
                                strokeWidth={2.5}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            ) : null}
                            {path
                              .filter(
                                (pt) => path.length === 1 || (i === 0 && keyIndexSet.has(pt.index)),
                              )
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
                        );
                      })}
                    </Fragment>
                  ))}
                </Svg>
                {keyLabels.map((item) => {
                  const hasHigherSeries = series.some((_, sIdx) => {
                    if (sIdx === 0) return false;
                    const other = points[item.index].values[sIdx];
                    return (
                      other !== null &&
                      other !== undefined &&
                      Number.isFinite(other) &&
                      other > item.value
                    );
                  });
                  const belowTop = y(item.value) + 6;
                  const placeBelow =
                    hasHigherSeries && belowTop + lineHeight <= topPad + height + lineHeight / 2;
                  return (
                    <View
                      key={`val-${points[item.index].key}`}
                      pointerEvents="none"
                      className="absolute items-center"
                      style={{
                        left: item.left,
                        width: item.width,
                        top: placeBelow ? belowTop : Math.max(0, y(item.value) - lineHeight - 6),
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
                  );
                })}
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

function InteractiveLineChart({
  accessibilityLabel,
  series,
  points,
  mode,
  selectedIndex,
  onSelectIndex,
  formatValue,
  formatTick,
  showKeyValues,
  range,
  testID,
}: {
  accessibilityLabel: string;
  series: readonly string[];
  points: readonly LineSample[];
  mode: 'line' | 'area';
  selectedIndex: number;
  onSelectIndex: (index: number) => void;
  formatValue: (value: number | null) => string;
  formatTick: (value: number) => string;
  showKeyValues: boolean;
  range?: readonly [number, number];
  testID?: string;
}) {
  const gradientPrefix = `line-area-${useId().replaceAll(':', '')}`;
  const [c0, c1, c2, guide, cursor, background] = useThemeColor([
    ...CHART_SERIES_TOKENS,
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
  const [preview, setPreview] = useState<string>();
  const active =
    preview === undefined ? selectedIndex : points.findIndex(({ key }) => key === preview);
  const index = points[active] ? active : selectedIndex;
  const point = points[index];
  const axis = measureAxis(points, width, em);
  const select = (x: number) => {
    setPreview(undefined);
    onSelectIndex(axis.nearest(x));
  };
  const gesture = useChartGesture({
    enabled: width > 0,
    onPreview: (x) => {
      setPreview(points[axis.nearest(x)].key);
    },
    onCancel: () => setPreview(undefined),
    onSelect: select,
    onRelease: select,
  });
  if (!point) return null;
  const { xs, ticks } = axis;
  const allValues = points.flatMap((p) => p.values.slice(0, series.length));
  const { ticks: levels, ratio } = sharedScale(allValues, { includeZero: true, range });
  const height = 144;
  const topPad = showKeyValues ? lineHeight + 6 : lineHeight / 2;
  const y = (n: number) => topPad + height * ratio(n);
  const baseline = y(0);
  const [a, b] = point.values;
  const readout = series.map((name, i) => ({ name, value: formatValue(point.values[i] ?? null) }));
  if (series.length === 2) {
    readout.push({
      name: series[1] + ' − ' + series[0],
      value: formatValue(a != null && b != null && Number.isFinite(b - a) ? b - a : null),
    });
  }
  const spoken = [
    point.label,
    ...readout.map(({ name, value }) => [name, value].filter(Boolean).join(' ')),
  ].join(', ');
  const primaryValues = points.map((p) => p.values[0] ?? null);
  const primaryTexts = primaryValues.map((v) => formatValue(v));
  const keyLabels =
    showKeyValues && width > 0
      ? pickLineKeyPoints(primaryValues, primaryTexts, xs, width, em, index)
      : [];

  return (
    <ContentStack gap="compact" testID={testID}>
      <Inline justify="between" wrap gap="tight">
        <Typography.Body emphasis="strong" fit="compress">
          {accessibilityLabel}
        </Typography.Body>
        <Typography.Compact emphasis="medium" format="numeric">
          {point.label}
        </Typography.Compact>
      </Inline>
      <View className="flex-row flex-wrap gap-x-4 gap-y-2">
        {readout.map(({ name, value }, i) => (
          <View key={name || String(i)} className="max-w-full gap-0.5">
            {name ? (
              <Inline gap="snug">
                {i < series.length ? (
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
                ) : null}
                <Typography.Caption fit="compress">{name}</Typography.Caption>
              </Inline>
            ) : null}
            <Typography.SectionTitle format="numeric">{value}</Typography.SectionTitle>
          </View>
        ))}
      </View>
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
        <GestureDetector gesture={gesture}>
          <View
            onLayout={onLayout}
            className="min-w-0 flex-1"
            style={{ height: topPad + height + lineHeight * 1.5 }}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={accessibilityLabel}
            accessibilityValue={{ min: 0, max: points.length - 1, now: index, text: spoken }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={({ nativeEvent: { actionName } }) => {
              if (actionName === 'increment' && index + 1 < points.length) onSelectIndex(index + 1);
              if (actionName === 'decrement' && index > 0) onSelectIndex(index - 1);
            }}
          >
            {width > 0 ? (
              <Svg width={width} height={topPad + height + lineHeight / 2} pointerEvents="none">
                {mode === 'area' ? (
                  <Defs>
                    {series.map((name, i) => (
                      <LinearGradient
                        key={name || String(i)}
                        id={`${gradientPrefix}-${i}`}
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <Stop offset="0" stopColor={colors[i]} stopOpacity={0.2} />
                        <Stop offset="1" stopColor={colors[i]} stopOpacity={0} />
                      </LinearGradient>
                    ))}
                  </Defs>
                ) : null}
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
                {levels[0] > 0 && levels[2] < 0 ? (
                  <Line
                    x1={0}
                    x2={width}
                    y1={baseline}
                    y2={baseline}
                    stroke={cursor}
                    strokeWidth={1}
                  />
                ) : null}
                <Line
                  x1={xs[index]}
                  x2={xs[index]}
                  y1={topPad}
                  y2={topPad + height}
                  stroke={cursor}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                {series.map((name, i) => (
                  <Fragment key={name || String(i)}>
                    {lineSegments(points, i, xs, y).map((path) => {
                      const coordinates = path.map(({ x, y: py }) => x + ',' + py).join(' ');
                      return (
                        <Fragment key={path[0].key}>
                          {mode === 'area' && path.length > 1 ? (
                            <Polygon
                              points={
                                path[0].x +
                                ',' +
                                baseline +
                                ' ' +
                                coordinates +
                                ' ' +
                                path[path.length - 1].x +
                                ',' +
                                baseline
                              }
                              fill={`url(#${gradientPrefix}-${i})`}
                            />
                          ) : null}
                          {path.length > 1 ? (
                            <Polyline
                              points={coordinates}
                              fill="none"
                              stroke={colors[i]}
                              strokeDasharray={CHART_LINE_PATTERNS[i]}
                              strokeWidth={2.5}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          ) : null}
                          {path.length === 1
                            ? path.map(({ x, y: py, key }) => (
                                <Circle key={key} cx={x} cy={py} r={2.5} fill={colors[i]} />
                              ))
                            : null}
                        </Fragment>
                      );
                    })}
                    {point.values[i] != null ? (
                      <Circle
                        cx={xs[index]}
                        cy={y(point.values[i])}
                        r={5}
                        fill={colors[i]}
                        stroke={background}
                        strokeWidth={2}
                      />
                    ) : null}
                  </Fragment>
                ))}
              </Svg>
            ) : null}
            {width > 0
              ? keyLabels
                  .filter((item) => item.index !== index)
                  .map((item) => (
                    <View
                      key={`val-${points[item.index].key}`}
                      pointerEvents="none"
                      className="absolute"
                      style={{
                        left: item.left,
                        width: item.width,
                        top: Math.max(0, y(item.value) - lineHeight - 6),
                      }}
                    >
                      <Typography.Caption
                        align="center"
                        tone="muted"
                        numberOfLines={1}
                        format="numeric"
                      >
                        {item.text}
                      </Typography.Caption>
                    </View>
                  ))
              : null}
            {width > 0
              ? ticks.map(({ index: i, left, width: tickWidth }) => (
                  <View
                    key={points[i].key}
                    className="absolute bottom-0"
                    style={{ left, width: tickWidth }}
                  >
                    <Typography.Caption
                      align="center"
                      tone={i === index ? 'default' : 'muted'}
                      numberOfLines={1}
                      format="numeric"
                    >
                      {points[i].tick ?? points[i].label}
                    </Typography.Caption>
                  </View>
                ))
              : null}
          </View>
        </GestureDetector>
      </Inline>
    </ContentStack>
  );
}
