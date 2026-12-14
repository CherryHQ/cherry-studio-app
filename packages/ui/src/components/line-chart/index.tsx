import { View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';

import { useThemeColor } from '../../utils/use-theme-color';
import { Typography } from '../typography';

export type LineChartProps = {
  accessibilityLabel: string;
  points: readonly { label: string; value: number }[];
};

/** A single ordered series. Include the full data in the accessible description. */
export function LineChart({ accessibilityLabel, points }: LineChartProps) {
  const [color] = useThemeColor(['chart-1']);
  const values = points.map((point) => point.value);
  if (points.length < 2 || !values.every(Number.isFinite)) return null;
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  const coordinates = values.map((value, i) => ({
    x: 5 + (290 * i) / (points.length - 1),
    y: range ? 105 - ((value - min) / range) * 100 : 55,
  }));
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{
        text: points.map(({ label, value }) => `${label} · ${value}`).join(', '),
      }}
    >
      <Svg width="100%" height={110} viewBox="0 0 300 110" preserveAspectRatio="none">
        <Polyline
          points={coordinates.map(({ x, y }) => `${x},${y}`).join(' ')}
          fill="none"
          stroke={color}
          strokeWidth={2}
        />
        {coordinates.map(({ x, y }) => (
          <Circle key={x} cx={x} cy={y} r={3} fill={color} />
        ))}
      </Svg>
      <View className="flex-row justify-between gap-2">
        <Typography.Caption fit="compress">
          {points[0].label} · {values[0]}
        </Typography.Caption>
        <Typography.Caption fit="compress" align="right">
          {points.at(-1)?.label} · {values.at(-1)}
        </Typography.Caption>
      </View>
    </View>
  );
}
