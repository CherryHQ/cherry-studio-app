import { Fragment } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';

import { Typography } from '../../components/typography';
import { ContentStack, Inline } from '../../layout/content-stack';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { useThemeColor } from '../../utils/use-theme-color';
import { type ChartRingToken } from '../shared/palette';
import { lineSegments, sharedScale } from '../shared/scale';

export type SparklineChartProps = {
  accessibilityLabel: string;
  label?: string;
  values: readonly (number | null)[];
  formatValue?: (value: number | null) => string;
  emptyLabel?: string;
  width?: number;
  height?: number;
  color?: ChartRingToken;
  testID?: string;
};

const defaultFormat = (value: number | null) => (value === null ? '—' : String(value));

/** Pure-display inline sparkline showing direction with start and end values. */
export function SparklineChart({
  accessibilityLabel,
  label,
  values,
  formatValue = defaultFormat,
  emptyLabel = '—',
  width = 84,
  height = 28,
  color = 'chart-4',
  testID,
}: SparklineChartProps) {
  const [strokeColor] = useThemeColor([color]);
  const { fontScale } = useWindowDimensions();
  const { width: containerWidth, onLayout } = useLayoutWidth();

  const finite = values
    .map((v, index) => ({ v, index }))
    .filter(
      (entry): entry is { v: number; index: number } =>
        entry.v !== null && Number.isFinite(entry.v),
    );

  if (finite.length === 0) {
    return (
      <Inline
        align="baseline"
        justify="between"
        gap="compact"
        testID={testID}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${accessibilityLabel}, ${emptyLabel}`}
      >
        {label ? <Typography.Compact fit="remaining">{label}</Typography.Compact> : null}
        <Typography.Caption format="numeric">{emptyLabel}</Typography.Caption>
      </Inline>
    );
  }

  if (finite.length === 1) {
    const only = formatValue(finite[0].v);
    return (
      <Inline
        align="baseline"
        justify="between"
        gap="compact"
        testID={testID}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${accessibilityLabel}, ${only}`}
      >
        {label ? <Typography.Compact fit="remaining">{label}</Typography.Compact> : null}
        <Typography.Compact emphasis="medium" format="numeric">
          {only}
        </Typography.Compact>
      </Inline>
    );
  }

  const first = finite[0];
  const last = finite[finite.length - 1];
  const startText = formatValue(first.v);
  const endText = formatValue(last.v);
  const padX = 3;
  const padY = 4;
  const plotW = Math.max(1, width - padX * 2);
  const plotH = Math.max(1, height - padY * 2);

  const { ratio } = sharedScale(values, { includeZero: false });
  const xs = values.map((_, i) => padX + (i / (values.length - 1)) * plotW);
  const y = (v: number) => padY + plotH * ratio(v);
  const samples = values.map((v, i) => ({ key: String(i), label: String(i), values: [v] }));
  const segments = lineSegments(samples, 0, xs, y);

  const stacked = fontScale > 1.2 || (containerWidth > 0 && containerWidth < 240);
  const spoken = `${accessibilityLabel}, ${startText} → ${endText}`;

  const graphic = (
    <Svg width={width} height={height} pointerEvents="none">
      {segments.map((path) => (
        <Fragment key={path[0].key}>
          {path.length > 1 ? (
            <Polyline
              points={path.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke={strokeColor}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
        </Fragment>
      ))}
      <Circle cx={xs[first.index]} cy={y(first.v)} r={2.2} fill={strokeColor} />
      <Circle cx={xs[last.index]} cy={y(last.v)} r={2.5} fill={strokeColor} />
    </Svg>
  );

  const readout = (
    <Inline align="baseline" gap="snug">
      <Typography.Caption format="numeric">{startText}</Typography.Caption>
      <Typography.Caption>→</Typography.Caption>
      <Typography.Compact emphasis="medium" format="numeric">
        {endText}
      </Typography.Compact>
    </Inline>
  );

  if (stacked) {
    return (
      <View
        onLayout={onLayout}
        accessible
        accessibilityRole="image"
        accessibilityLabel={spoken}
        testID={testID}
      >
        <ContentStack gap="tight">
          <Inline align="baseline" justify="between" gap="compact" wrap>
            {label ? <Typography.Compact fit="shrink">{label}</Typography.Compact> : null}
            {readout}
          </Inline>
          {graphic}
        </ContentStack>
      </View>
    );
  }

  return (
    <View
      onLayout={onLayout}
      accessible
      accessibilityRole="image"
      accessibilityLabel={spoken}
      testID={testID}
    >
      <Inline align="center" justify="between" gap="compact">
        {label ? <Typography.Compact fit="remaining">{label}</Typography.Compact> : null}
        <Inline align="center" gap="compact">
          {graphic}
          {readout}
        </Inline>
      </Inline>
    </View>
  );
}
