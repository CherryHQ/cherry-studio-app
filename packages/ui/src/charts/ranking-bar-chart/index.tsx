import { View } from 'react-native';

import { Typography } from '../../components/typography';
import { ContentStack, Inline } from '../../layout/content-stack';
import { ChartEmpty } from '../shared/chart-empty';
import { CHART_BG_CLASSES, stableTokenAt } from '../shared/palette';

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
  /** A shared origin lets gains and losses extend in opposite directions. */
  signed?: boolean;
  accessibilityLabel: string;
  formatValue?: (value: number | null) => string;
  emptyLabel?: string;
  testID?: string;
};

const defaultFormat = (value: number | null) => (value === null ? '—' : String(value));

/** Read-only rankings with an optional shared zero for gains and losses. */
export function RankingBarChart({
  items,
  signed = false,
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
  const negativeSpan = signed
    ? items.reduce(
        (max, { value }) =>
          value !== null && Number.isFinite(value) ? Math.max(max, -value) : max,
        0,
      )
    : 0;
  // Normalize before adding the two ends so large finite values cannot overflow.
  const scale = Math.max(maxPositive, negativeSpan) || 1;
  const span = maxPositive / scale + negativeSpan / scale || 1;
  const origin = (negativeSpan / scale / span) * 100;

  const spoken = [
    accessibilityLabel,
    ...items.map((item) => `${item.label} ${formatValue(item.value)}`),
  ].join(', ');

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={spoken} testID={testID}>
      <ContentStack gap="compact">
        {items.map((item, index) => {
          const value = item.value;
          const extent =
            value !== null && Number.isFinite(value) && (signed || value > 0)
              ? (value / scale / span) * 100
              : 0;
          const colorIndex = item.colorKey
            ? stableTokenAt(item.colorKey, index, CHART_BG_CLASSES.length)
            : index % CHART_BG_CLASSES.length;
          const barClass = CHART_BG_CLASSES[colorIndex];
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
                {extent !== 0 ? (
                  <View
                    className={`absolute h-full rounded-full ${barClass}`}
                    style={{
                      left: `${Math.max(0, origin + Math.min(0, extent))}%`,
                      width: `${Math.abs(extent)}%`,
                    }}
                  />
                ) : null}
                {origin > 0 && origin < 100 ? (
                  <View
                    className="absolute h-full w-px bg-foreground"
                    style={{ left: `${origin}%` }}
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
