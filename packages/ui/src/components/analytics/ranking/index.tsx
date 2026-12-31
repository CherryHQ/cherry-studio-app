import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { seriesColorAt } from '@ui/charts/shared/palette';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';
import { View } from 'react-native';

type RankedItem = {
  id: string;
  label: string;
  value: string;
  caption?: string | null;
  ratio: number;
  accessibilityLabel: string;
  onPress: () => void;
};
type Share = RankedItem & { percentage: string; columnAccessibilityLabel: string };
type Sample = RankedItem & { count: string };

function Empty({ label, rows }: { label: string; rows?: boolean }) {
  return (
    <View
      accessible
      accessibilityLabel={label}
      className={rows ? 'gap-6 py-4' : 'flex-row justify-around py-6'}
    >
      {[0, 1, 2].map((index) => (
        <View
          key={index}
          className={
            rows
              ? 'h-1 rounded-full bg-secondary'
              : 'h-24 w-9 rounded-xl border-continuous bg-secondary'
          }
        />
      ))}
    </View>
  );
}

function Track({ index, ratio }: { index: number; ratio: number }) {
  return (
    <View className="h-1 overflow-hidden rounded-full bg-secondary">
      <View
        className={`h-full rounded-full ${seriesColorAt(index)}`}
        style={{ width: `${ratio * 100}%` }}
      />
    </View>
  );
}

/** Give the first three entries columns and keep the remaining entries in source order. */
export function Ranking({
  items,
  emptyLabel,
  children,
}: {
  items: readonly Share[];
  emptyLabel: string;
  children?: ReactNode;
}) {
  const columnCount = 3;
  return (
    <ContentStack gap="section">
      {items.length === 0 ? <Empty label={emptyLabel} /> : null}
      <Inline align="stretch" gap="item">
        {items.slice(0, columnCount).map((item, index) => (
          <TactilePressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={item.columnAccessibilityLabel}
            className="min-w-0 flex-1"
            contentClassName="items-center gap-2"
            onPress={item.onPress}
          >
            <Typography.SectionTitle format="numeric">{item.percentage}</Typography.SectionTitle>
            <View className="h-24 w-9 justify-end overflow-hidden rounded-xl border-continuous bg-secondary">
              <View
                className={`w-full rounded-t-sm ${seriesColorAt(index)}`}
                style={{ height: `${item.ratio * 100}%` }}
              />
            </View>
            <Typography.Caption align="center" emphasis="medium" tone="default" numberOfLines={2}>
              {item.label}
            </Typography.Caption>
            {item.caption ? (
              <Typography.Caption align="center" numberOfLines={1}>
                {item.caption}
              </Typography.Caption>
            ) : null}
            <Typography.Caption align="center">{item.value}</Typography.Caption>
          </TactilePressable>
        ))}
      </Inline>
      {items.slice(columnCount).map((item, index) => (
        <TactilePressable
          key={item.id}
          accessibilityRole="button"
          accessibilityLabel={item.accessibilityLabel}
          contentClassName="gap-2"
          onPress={item.onPress}
        >
          <Inline gap="item" justify="between">
            <Typography.Compact fit="remaining" numberOfLines={2}>
              {item.label}
            </Typography.Compact>
            <Typography.Caption>{item.value}</Typography.Caption>
            <Glyph icon={ChevronRightIcon} tone="muted" />
          </Inline>
          {item.caption ? (
            <Typography.Caption numberOfLines={1}>{item.caption}</Typography.Caption>
          ) : null}
          <Track index={index + columnCount} ratio={item.ratio} />
        </TactilePressable>
      ))}
      {children}
    </ContentStack>
  );
}

export function Samples({ items, emptyLabel }: { items: readonly Sample[]; emptyLabel: string }) {
  if (!items.length) return <Empty rows label={emptyLabel} />;
  return (
    <>
      {items.map((item, index) => (
        <TactilePressable
          key={item.id}
          accessibilityRole="button"
          accessibilityLabel={item.accessibilityLabel}
          contentClassName="gap-2"
          onPress={item.onPress}
        >
          <Inline align="baseline" gap="item" justify="between">
            <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={2}>
              {item.label}
            </Typography.Compact>
            <Typography.Caption>{item.value}</Typography.Caption>
          </Inline>
          <Inline align="stretch" gap="compact" justify="between" wrap>
            <Typography.Caption fit="shrink">{item.caption}</Typography.Caption>
            <Typography.Caption>{item.count}</Typography.Caption>
          </Inline>
          <Track index={index} ratio={item.ratio} />
        </TactilePressable>
      ))}
    </>
  );
}
