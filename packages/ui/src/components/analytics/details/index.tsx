import { Badge, type BadgeProps } from '@ui/components/chip/badge';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

export function Figure({ children }: { children: string }) {
  return (
    <Text
      adjustsFontSizeToFit
      className="font-semibold text-4xl text-foreground tabular-nums"
      minimumFontScale={0.6}
      numberOfLines={1}
      selectable
    >
      {children}
    </Text>
  );
}

export function PairTrack({ first, second }: { first: number; second: number }) {
  const sum = first + second;
  if (!Number.isFinite(sum) || sum <= 0) return null;
  return (
    <View
      accessibilityElementsHidden
      className="h-1.5 flex-row gap-1 overflow-hidden rounded-full"
      importantForAccessibility="no-hide-descendants"
    >
      {first ? <View className="rounded-full bg-foreground" style={{ flex: first / sum }} /> : null}
      {second ? (
        <View className="rounded-full bg-muted-foreground" style={{ flex: second / sum }} />
      ) : null}
    </View>
  );
}

export function Columns({ children }: { children: ReactNode }) {
  return <View className="flex-row flex-wrap gap-x-6 gap-y-5">{children}</View>;
}

export function Column({
  label,
  value,
  secondary,
  children,
}: {
  label: string;
  value: string;
  secondary?: boolean;
  children?: ReactNode;
}) {
  return (
    <View className="min-w-32 flex-1 gap-3">
      <ContentStack gap="tight">
        <Inline gap="snug">
          <View
            className={
              secondary
                ? 'size-1.5 rounded-full bg-muted-foreground'
                : 'size-1.5 rounded-full bg-foreground'
            }
          />
          <Typography.Description>{label}</Typography.Description>
        </Inline>
        <Typography.SubsectionTitle emphasis="medium" format="numeric" selectable>
          {value}
        </Typography.SubsectionTitle>
      </ContentStack>
      {children}
    </View>
  );
}

const directions = { up: '↑', down: '↓', flat: '→' };

/** A standalone result. The caller decides whether the change is favorable. */
export function Metric({
  label,
  value,
  change,
}: {
  label: string;
  value: string | number;
  change?: { label: string; trend?: keyof typeof directions; tone?: BadgeProps['tone'] };
}) {
  const amount = (
    <Typography.SectionTitle format="numeric" fit={change ? 'compress' : undefined}>
      {value}
    </Typography.SectionTitle>
  );
  return (
    <ContentStack gap="tight">
      <Typography.Description>{label}</Typography.Description>
      {change ? (
        <Inline wrap gap="compact">
          {amount}
          <Badge.Inline
            label={change.trend ? directions[change.trend] + ' ' + change.label : change.label}
            tone={change.tone}
          />
        </Inline>
      ) : (
        amount
      )}
    </ContentStack>
  );
}

export function Value({ label, value }: { label: string; value: string }) {
  return (
    <View className="min-w-32 flex-1 gap-1">
      <Typography.Caption>{label}</Typography.Caption>
      <Typography.Heading emphasis="medium" format="numeric" selectable>
        {value}
      </Typography.Heading>
    </View>
  );
}
export function Amount({
  unit,
  description,
  value,
}: {
  unit: string;
  description: string;
  value: string;
}) {
  return (
    <View className="flex-row flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <Inline align="baseline" gap="compact" size="compress" wrap>
        <Typography.Compact emphasis="medium">{unit}</Typography.Compact>
        <Typography.Caption>{description}</Typography.Caption>
      </Inline>
      <Typography.SubsectionTitle emphasis="medium" format="numeric" selectable>
        {value}
      </Typography.SubsectionTitle>
    </View>
  );
}
