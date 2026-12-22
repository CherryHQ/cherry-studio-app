import { View } from 'react-native';

import { Typography } from '../../components/typography';
import { ContentStack, Inline } from '../../layout/content-stack';
import { ChartEmpty } from '../shared/chart-empty';
import { CHART_RING_BG_CLASSES, stableTokenAt } from '../shared/palette';

export type RankingBarChartItem = {
  key: string;
  label: string;
  /** Comparable raw amount. Null marks missing data without inventing zero. */
  value: number | null;
  /** Optional stable key for consistent category color across reorders. */
  colorKey?: string;
};

export type RankingBarChartProps = {
  items: readonly RankingBarChartItem[];
  accessibilityLabel: string;
  formatValue?: (value: number | null) => string;
  emptyLabel?: string;
  testID?: string;
};

const defaultFormat = (value: number | null) => (value === null ? '—' : String(value));

/** Pure-display horizontal ranking bars scaled to the largest positive comparable value. */
export function RankingBarChart({
  items,
  accessibilityLabel,
  formatValue = defaultFormat,
  emptyLabel,
  testID,
}: RankingBarChartProps) {
  if (items.length === 0) {
    return <ChartEmpty label={emptyLabel ?? accessibilityLabel} variant="ranking" />;
  }

  const maxPositive = items.reduce(
    (max, item) =>
      item.value !== null && Number.isFinite(item.value) && item.value > max ? item.value : max,
    0,
  );

  const spoken = [
    accessibilityLabel,
    ...items.map((item) => `${item.label} ${formatValue(item.value)}`),
  ].join(', ');

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={spoken} testID={testID}>
      <ContentStack gap="compact">
        {items.map((item, index) => {
          const value = item.value;
          const widthPercent =
            value !== null && Number.isFinite(value) && value > 0 && maxPositive > 0
              ? Math.min(100, (value / maxPositive) * 100)
              : 0;
          const colorIndex = item.colorKey
            ? stableTokenAt(item.colorKey, index, CHART_RING_BG_CLASSES.length)
            : index % CHART_RING_BG_CLASSES.length;
          const barClass = CHART_RING_BG_CLASSES[colorIndex];
          return (
            <ContentStack key={item.key} gap="tight">
              <Inline align="baseline" justify="between" gap="compact">
                <Typography.Compact fit="remaining" numberOfLines={2}>
                  {item.label}
                </Typography.Compact>
                <Typography.Compact emphasis="medium" format="numeric" align="right">
                  {formatValue(item.value)}
                </Typography.Compact>
              </Inline>
              <View className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                {widthPercent > 0 ? (
                  <View
                    className={`h-full rounded-full ${barClass}`}
                    style={{ width: `${widthPercent}%` }}
                  />
                ) : null}
              </View>
            </ContentStack>
          );
        })}
      </ContentStack>
    </View>
  );
}
