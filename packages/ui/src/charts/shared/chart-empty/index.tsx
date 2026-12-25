import { View } from 'react-native';

import { Typography } from '../../../components/typography';
import { ContentStack, Inline } from '../../../layout/content-stack';

export type ChartEmptyVariant = 'bar' | 'line' | 'donut' | 'ranking' | 'sparkline';

export function ChartEmpty({
  label,
  variant = 'line',
}: {
  label: string;
  variant?: ChartEmptyVariant;
}) {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      className="items-center justify-center gap-3 py-4"
    >
      {variant === 'donut' ? (
        <View className="size-24 rounded-full border-8 border-secondary" />
      ) : variant === 'ranking' ? (
        <View className="w-full gap-3">
          {[0.72, 0.48, 0.28].map((fraction) => (
            <View key={fraction} className="h-2 w-full overflow-hidden rounded-full bg-secondary">
              <View
                className="h-full rounded-full bg-border-subtle"
                style={{ width: `${fraction * 100}%` }}
              />
            </View>
          ))}
        </View>
      ) : variant === 'sparkline' ? (
        <View className="h-0.5 w-16 rounded-full bg-border-subtle" />
      ) : variant === 'bar' ? (
        <View className="h-20 flex-row items-end justify-center gap-2">
          {[0.28, 0.56, 0.42, 0.8, 0.6].map((fraction) => (
            <View
              key={fraction}
              className="w-4 rounded-t-sm border border-dashed border-border-strong bg-secondary"
              style={{ height: `${fraction * 100}%` }}
            />
          ))}
        </View>
      ) : (
        <View className="h-16 w-full justify-between">
          {[0, 1, 2].map((line) => (
            <View key={line} className="border-t border-border-subtle" />
          ))}
        </View>
      )}
      <Typography.Caption align="center">{label}</Typography.Caption>
    </View>
  );
}

export function ChartSingleValue({
  title,
  label,
  value,
}: {
  title?: string;
  label: string;
  value: string;
}) {
  return (
    <ContentStack gap="compact">
      {title ? <Typography.Body emphasis="strong">{title}</Typography.Body> : null}
      <Inline align="baseline" justify="between" gap="compact" wrap>
        <Typography.Description>{label}</Typography.Description>
        <Typography.SectionTitle format="numeric">{value}</Typography.SectionTitle>
      </Inline>
    </ContentStack>
  );
}
