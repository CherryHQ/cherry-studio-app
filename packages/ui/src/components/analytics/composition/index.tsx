import { barColors, type ChartSeries } from '@ui/charts/shared/palette';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';
import { View } from 'react-native';

type Part = { label: string; value: string; accessibilityLabel?: string };
type Group = Part & { series: ChartSeries; rows: readonly Part[] };

type CompositionProps = {
  header: ReactNode;
  groups: readonly Group[];
  shares: readonly { series: ChartSeries; value: number }[];
  children?: ReactNode;
};

export function Composition({ header, groups, shares, children }: CompositionProps) {
  return (
    <View className="gap-5 rounded-3xl border-continuous bg-card p-5">
      {header}
      <Inline align="stretch" gap="section">
        {groups.map((group) => (
          <ContentStack key={group.series} gap="tight" size="remaining">
            <Inline gap="snug">
              <View className={`size-1.5 rounded-full ${barColors[group.series]}`} />
              <Typography.Caption fit="shrink">{group.label}</Typography.Caption>
            </Inline>
            <Typography.Title format="numeric" accessibilityLabel={group.accessibilityLabel}>
              {group.value}
            </Typography.Title>
          </ContentStack>
        ))}
      </Inline>
      <View
        className="h-2.5 flex-row gap-0.5 overflow-hidden rounded-full bg-secondary"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {shares.map(({ series, value }) =>
          value > 0 ? (
            <View key={series} className={barColors[series]} style={{ flex: value }} />
          ) : null,
        )}
      </View>
      <Inline align="stretch" gap="section">
        {groups.map((group) => (
          <ContentStack key={group.series} gap="item" size="remaining">
            {group.rows.map(({ label, value, accessibilityLabel }) => (
              <Inline key={label} align="baseline" gap="tight" justify="between" wrap>
                <Typography.Caption fit="shrink">{label}</Typography.Caption>
                <Typography.Caption tone="default" accessibilityLabel={accessibilityLabel}>
                  {value}
                </Typography.Caption>
              </Inline>
            ))}
          </ContentStack>
        ))}
      </Inline>
      {children}
    </View>
  );
}
