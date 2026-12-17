import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { ContentStack, Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { Badge } from '../chip/badge';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

export type FootprintHeroProps = {
  eyebrow: string;
  headlineValue: string;
  headlineUnit: string;
  subtitle: string;
  streakBadge?: string;
  children: ReactNode;
  testID?: string;
};

/** Canvas-level Days Together header paired with a single quiet heatmap surface below. */
export function FootprintHero({
  eyebrow,
  headlineValue,
  headlineUnit,
  subtitle,
  streakBadge,
  children,
  testID,
}: FootprintHeroProps) {
  return (
    <View className="gap-5 pt-2" testID={testID}>
      <View className="gap-2 px-1">
        <Inline gap="item" justify="between" wrap>
          <Typography.Caption emphasis="medium">{eyebrow}</Typography.Caption>
          {streakBadge ? <Badge accessible label={streakBadge} tone="positive" /> : null}
        </Inline>
        <Inline align="baseline" gap="compact" wrap>
          <Text className="font-semibold text-4xl text-foreground tabular-nums">
            {headlineValue}
          </Text>
          <Typography.Heading tone="muted">{headlineUnit}</Typography.Heading>
        </Inline>
        <Typography.Description>{subtitle}</Typography.Description>
      </View>
      <View className="rounded-2xl border-continuous bg-card p-4">{children}</View>
    </View>
  );
}

export type FootprintSummaryCardItem = {
  id: string;
  label: string;
  value: string;
  detail: string;
  badge?: string;
  testID?: string;
};

/** Unified monochrome grouped inset surface with hairline dividers for Partner, Rhythm, and Creations. */
export function FootprintSummaryGrid({
  items,
  testID,
}: {
  items: readonly FootprintSummaryCardItem[];
  testID?: string;
}) {
  return (
    <View className="overflow-hidden rounded-2xl border-continuous bg-card" testID={testID}>
      {items.map((item, index) => (
        <View
          className={cn('gap-1 px-4 py-3.5', index > 0 && 'border-t border-border-subtle')}
          key={item.id}
          testID={item.testID}
        >
          <Inline gap="item" justify="between">
            <Typography.Caption>{item.label}</Typography.Caption>
            {item.badge ? <Badge label={item.badge} tone="neutral" /> : null}
          </Inline>
          <Typography.Heading format="numeric" numberOfLines={1}>
            {item.value}
          </Typography.Heading>
          <Typography.Caption numberOfLines={2}>{item.detail}</Typography.Caption>
        </View>
      ))}
    </View>
  );
}

export type FootprintReportStudioProps = {
  eyebrow: string;
  title: string;
  description: string;
  periodControl: ReactNode;
  action: ReactNode;
  testID?: string;
};

/** Canvas-level editorial studio housing the period picker and pill CTA with generous whitespace. */
export function FootprintReportStudio({
  eyebrow,
  title,
  description,
  periodControl,
  action,
  testID,
}: FootprintReportStudioProps) {
  return (
    <View className="gap-4 px-1 pt-2" testID={testID}>
      <ContentStack gap="snug">
        <Typography.Caption emphasis="medium">{eyebrow}</Typography.Caption>
        <Typography.SubsectionTitle>{title}</Typography.SubsectionTitle>
        <Typography.Description>{description}</Typography.Description>
      </ContentStack>
      {periodControl}
      {action}
    </View>
  );
}

export type FootprintQuietLinkProps = {
  label: string;
  detail?: string;
  onPress: () => void;
  testID?: string;
};

/** Quiet secondary link tucking raw token & cost billing away from the primary editorial flow. */
export function FootprintQuietLink({ label, detail, onPress, testID }: FootprintQuietLinkProps) {
  return (
    <TactilePressable
      accessibilityRole="button"
      className="rounded-2xl border-t border-border-subtle active:bg-secondary"
      contentClassName="min-h-12 flex-row items-center justify-between gap-3 px-2 py-3"
      onPress={onPress}
      testID={testID}
    >
      <Typography.Description fit="remaining">{label}</Typography.Description>
      <Inline gap="snug">
        {detail ? <Typography.Caption format="numeric">{detail}</Typography.Caption> : null}
        <Glyph icon={ChevronRightIcon} size="caption" tone="muted" />
      </Inline>
    </TactilePressable>
  );
}
