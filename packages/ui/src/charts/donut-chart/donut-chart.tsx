import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';

import { ValueRow } from '../../components/section/value-row';
import { Typography } from '../../components/typography';
import { ContentStack, Inline } from '../../layout/content-stack';
import { useLayoutWidth } from '../../layout/use-layout-width';
import { useThemeColor } from '../../utils/use-theme-color';
import { ChartEmpty } from '../shared/chart-empty';
import { CHART_BG_CLASSES, CHART_TOKENS, stableTokenAt } from '../shared/palette';

const DONUT_DIAMETER = 144;
const DONUT_STROKE = 18;
const SLICE_GAP = 2;

export type DonutChartItem = {
  key: string;
  label: string;
  value: number | null;
  /** Optional stable key for consistent category color across reorders. */
  colorKey?: string;
};

export type DonutChartProps = {
  items: readonly DonutChartItem[];
  accessibilityLabel: string;
  formatValue?: (value: number | null) => string;
  formatPercent?: (ratio: number) => string;
  totalLabel?: string;
  emptyLabel?: string;
  testID?: string;
};

const defaultFormatValue = (value: number | null) => (value === null ? '—' : String(value));
const defaultFormatPercent = (ratio: number) => `${(ratio * 100).toFixed(1)}%`;

/** Pure-display SVG donut chart with center total, clockwise shares, and legend reflow. */
export function DonutChart({
  items,
  accessibilityLabel,
  formatValue = defaultFormatValue,
  formatPercent = defaultFormatPercent,
  totalLabel,
  emptyLabel,
  testID,
}: DonutChartProps) {
  const { width, onLayout } = useLayoutWidth();
  const { fontScale } = useWindowDimensions();
  const [trackColor, ...sliceColors] = useThemeColor(['secondary', ...CHART_TOKENS]);

  if (items.length === 0) {
    return <ChartEmpty label={emptyLabel ?? accessibilityLabel} variant="donut" />;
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

  const center = DONUT_DIAMETER / 2;
  const radius = center - DONUT_STROKE / 2 - 1;
  const circumference = 2 * Math.PI * radius;
  const positiveCount = items.filter((item) => (item.value ?? 0) > 0).length;
  let cumulative = 0;
  const slices = items.map((item, index) => {
    const ratio = (item.value ?? 0) / sum;
    const colorIndex = item.colorKey
      ? stableTokenAt(item.colorKey, index, sliceColors.length)
      : index % sliceColors.length;
    const arcLength = circumference * ratio;
    const applyGap = positiveCount > 1 && arcLength > SLICE_GAP * 3;
    const drawLength = applyGap ? arcLength - SLICE_GAP : arcLength;
    const offset = -circumference * cumulative - (applyGap ? SLICE_GAP / 2 : 0);
    cumulative += ratio;
    return {
      item,
      ratio,
      color: sliceColors[colorIndex],
      dotClass: CHART_BG_CLASSES[colorIndex],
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
      style={{ width: DONUT_DIAMETER, height: DONUT_DIAMETER }}
    >
      <Svg width={DONUT_DIAMETER} height={DONUT_DIAMETER} style={StyleSheet.absoluteFill}>
        <Circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={DONUT_STROKE}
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
                strokeWidth={DONUT_STROKE}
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
