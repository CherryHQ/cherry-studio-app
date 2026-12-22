import { Fragment, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Svg, { Circle, Line, Polygon, Polyline } from 'react-native-svg';
import { useResolveClassNames } from 'uniwind';

import { ContentStack, Inline } from '../../layout/content-stack';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { useThemeColor } from '../../utils/use-theme-color';
import { Typography } from '../typography';
import { useChartGesture } from '../use-chart-gesture';
import { lineAxis, lineSegments, type LineSample, sharedScale } from './geometry';

export type LineChartProps = {
  accessibilityLabel: string;
  points: readonly LineSample[];
  series: readonly string[];
  mode?: 'line' | 'area' | 'compact';
  selectedIndex: number;
  onSelectIndex: (index: number) => void;
  formatTick: (value: number) => string;
  formatValue: (value: number | null) => string;
};

const levelKeys = ['high', 'middle', 'low'];
const patterns = [undefined, '7 4', '2 4'];

export function LineChart({
  accessibilityLabel,
  series,
  points,
  mode = 'line',
  selectedIndex,
  onSelectIndex,
  formatValue,
  formatTick,
}: LineChartProps) {
  const [blue, amber, teal, guide, cursor, background] = useThemeColor([
    'chart-4',
    'tag-amber-foreground',
    'chart-3',
    'border',
    'muted-foreground',
    'background',
  ]);
  const colors = [blue, amber, teal];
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
  const axis = points.length > 1 ? lineAxis(points, width, em) : undefined;
  const select = (x: number) => {
    setPreview(undefined);
    if (axis) onSelectIndex(axis.nearest(x));
  };
  const gesture = useChartGesture({
    enabled: !!axis && width > 0,
    onPreview: (x) => {
      if (axis) setPreview(points[axis.nearest(x)].key);
    },
    onCancel: () => setPreview(undefined),
    onSelect: select,
    onRelease: select,
  });
  if (!point || !axis || !series.length || series.length > 3) return null;
  const { xs, ticks } = axis;
  const { ticks: levels, ratio } = sharedScale(points);
  const compact = mode === 'compact';
  const height = compact ? 56 : 144;
  const y = (n: number) => lineHeight / 2 + height * ratio(n);
  const baseline = y(0);
  const [a, b] = point.values;
  const readout = series.map((name, i) => ({ name, value: formatValue(point.values[i]) }));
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
  return (
    <ContentStack gap="compact">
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
          <View key={name} className="max-w-full gap-0.5">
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
                      strokeDasharray={patterns[i]}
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
        {compact ? null : (
          <View
            className="items-end justify-between"
            style={{ height: height + lineHeight }}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
          >
            {levels.map((n, i) => (
              <Typography.Caption key={levelKeys[i]} format="numeric">
                {formatTick(n)}
              </Typography.Caption>
            ))}
          </View>
        )}
        <GestureDetector gesture={gesture}>
          <View
            onLayout={onLayout}
            className="min-w-0 flex-1"
            style={{ height: height + lineHeight * (compact ? 1 : 2) }}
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
              <Svg width={width} height={height + lineHeight} pointerEvents="none">
                {compact
                  ? null
                  : levels.map((level, i) => (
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
                  y1={lineHeight / 2}
                  y2={height + lineHeight / 2}
                  stroke={cursor}
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                {series.map((name, i) => (
                  <Fragment key={name}>
                    {lineSegments(points, i, xs, y).map((path) => {
                      const coordinates = path.map(({ x, y }) => x + ',' + y).join(' ');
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
                              fill={colors[i]}
                              fillOpacity={0.12}
                            />
                          ) : null}
                          {path.length > 1 ? (
                            <Polyline
                              points={coordinates}
                              fill="none"
                              stroke={colors[i]}
                              strokeDasharray={patterns[i]}
                              strokeWidth={2.5}
                              strokeLinejoin="round"
                            />
                          ) : null}
                          {path.length === 1 || (!compact && points.length <= 12)
                            ? path.map(({ x, y, key }) => (
                                <Circle key={key} cx={x} cy={y} r={2.5} fill={colors[i]} />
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
            {compact || !width
              ? null
              : ticks.map(({ index: i, left, width: tickWidth }) => (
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
                ))}
          </View>
        </GestureDetector>
      </Inline>
    </ContentStack>
  );
}
