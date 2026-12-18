import CalendarIcon from '@cherrystudio/app-icons/icons/calendar';
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import XIcon from '@cherrystudio/app-icons/icons/x';
import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { triggerHaptic } from '../../haptics';
import { ContentStack, Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { pressSurface } from '../../utils/press-surface';
import { Button } from '../button';
import { Badge } from '../chip/badge';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

export type FootprintPulseHeaderProps = {
  eyebrow: string;
  headlineValue: string;
  headlineUnit: string;
  subtitle: string;
  streakBadge?: string;
  testID?: string;
};

/** Compact Layer-1 emotional pulse header breathing directly on the page canvas. */
export function FootprintPulseHeader({
  eyebrow,
  headlineValue,
  headlineUnit,
  subtitle,
  streakBadge,
  testID,
}: FootprintPulseHeaderProps) {
  return (
    <View className="gap-1.5 px-1 pt-2" testID={testID}>
      <Inline gap="item" justify="between" wrap>
        <Typography.Caption emphasis="medium">{eyebrow}</Typography.Caption>
        {streakBadge ? <Badge accessible label={streakBadge} tone="positive" /> : null}
      </Inline>
      <Inline align="baseline" gap="compact" wrap>
        <Text className="font-semibold text-4xl text-foreground tabular-nums">{headlineValue}</Text>
        <Typography.Heading tone="muted">{headlineUnit}</Typography.Heading>
      </Inline>
      <Typography.Description>{subtitle}</Typography.Description>
    </View>
  );
}

export type FootprintRangeOption = {
  id: string;
  label: string;
  selected: boolean;
  onPress: () => void;
  testID?: string;
};

export type FootprintActiveFilterChip = {
  id: string;
  label: string;
  removeLabel: string;
  onRemove: () => void;
  testID?: string;
};

export type FootprintFilterBarProps = {
  sectionTitle: string;
  rangeOptions: readonly FootprintRangeOption[];
  customRange?: {
    label: string;
    selected: boolean;
    onPress: () => void;
    testID?: string;
  };
  periodRangeLabel?: string;
  periodShift?: {
    previousLabel: string;
    nextLabel: string;
    previousDisabled: boolean;
    nextDisabled: boolean;
    onPrevious: () => void;
    onNext: () => void;
  };
  metricControl: ReactNode;
  activeFilters?: readonly FootprintActiveFilterChip[];
  testID?: string;
};

/** Compact Layer-2 filter toolbar: range pills, metric toggle, optional period shift, and Rest=Silent active chips. */
export function FootprintFilterBar({
  sectionTitle,
  rangeOptions,
  customRange,
  periodRangeLabel,
  periodShift,
  metricControl,
  activeFilters,
  testID,
}: FootprintFilterBarProps) {
  return (
    <View className="gap-3" testID={testID}>
      <Inline gap="item" justify="between">
        <Typography.SubsectionTitle fit="remaining">{sectionTitle}</Typography.SubsectionTitle>
        {periodRangeLabel ? (
          <Inline gap="tight">
            {periodShift ? (
              <Button
                accessibilityLabel={periodShift.previousLabel}
                disabled={periodShift.previousDisabled}
                icon={<ChevronLeftIcon />}
                onPress={periodShift.onPrevious}
                size="xs"
                variant="ghost"
                testID="footprint-period-prev"
              />
            ) : null}
            <Typography.Caption format="numeric">{periodRangeLabel}</Typography.Caption>
            {periodShift ? (
              <Button
                accessibilityLabel={periodShift.nextLabel}
                disabled={periodShift.nextDisabled}
                icon={<ChevronRightIcon />}
                onPress={periodShift.onNext}
                size="xs"
                variant="ghost"
                testID="footprint-period-next"
              />
            ) : null}
          </Inline>
        ) : null}
      </Inline>

      <ScrollView
        contentContainerClassName="flex-row items-center gap-2 pr-2"
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
      >
        {rangeOptions.map((option) => (
          <TactilePressable
            accessibilityRole="button"
            accessibilityState={{ selected: option.selected }}
            className={cn(
              'rounded-full border px-3.5 py-1.5',
              option.selected
                ? 'border-foreground bg-foreground'
                : 'border-border-subtle bg-card active:bg-secondary',
            )}
            key={option.id}
            onPress={() => {
              triggerHaptic('selection');
              option.onPress();
            }}
            testID={option.testID}
          >
            <Text
              className={cn(
                'font-medium text-xs',
                option.selected ? 'text-background' : 'text-foreground',
              )}
              numberOfLines={1}
            >
              {option.label}
            </Text>
          </TactilePressable>
        ))}

        {customRange ? (
          <TactilePressable
            accessibilityRole="button"
            accessibilityState={{ selected: customRange.selected }}
            className={cn(
              'rounded-full border px-3 py-1.5',
              customRange.selected
                ? 'border-foreground bg-foreground'
                : 'border-border-subtle bg-card active:bg-secondary',
            )}
            contentClassName="flex-row items-center gap-1.5"
            onPress={() => {
              triggerHaptic('selection');
              customRange.onPress();
            }}
            testID={customRange.testID}
          >
            <CalendarIcon
              className={cn(
                'size-3.5 shrink-0',
                customRange.selected ? 'text-background' : 'text-muted-foreground',
              )}
            />
            <Text
              className={cn(
                'font-medium text-xs',
                customRange.selected ? 'text-background' : 'text-foreground',
              )}
              numberOfLines={1}
            >
              {customRange.label}
            </Text>
          </TactilePressable>
        ) : null}
      </ScrollView>

      {metricControl}

      {activeFilters && activeFilters.length > 0 ? (
        <ScrollView
          contentContainerClassName="flex-row items-center gap-2 pr-2"
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          testID="footprint-active-filters"
        >
          {activeFilters.map((chip) => (
            <TactilePressable
              accessibilityLabel={chip.removeLabel}
              accessibilityRole="button"
              className="rounded-full border border-border-selected bg-secondary px-3 py-1"
              contentClassName="flex-row items-center gap-1.5"
              key={chip.id}
              onPress={() => {
                triggerHaptic('selection');
                chip.onRemove();
              }}
              testID={chip.testID}
            >
              <Typography.Caption emphasis="medium" numberOfLines={1} tone="default">
                {chip.label}
              </Typography.Caption>
              <Glyph icon={XIcon} size="caption" tone="muted" />
            </TactilePressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

export type FootprintKpiItem = {
  id: string;
  label: string;
  value: string;
  emphasized?: boolean;
  testID?: string;
};

export type FootprintAnalyticsSurfaceProps = {
  kpis: readonly FootprintKpiItem[];
  chartTitle: string;
  chartModeControl: ReactNode;
  chartSelection?: {
    label: string;
    value: string;
    actionLabel?: string;
    onAction?: () => void;
    clearLabel: string;
    onClear: () => void;
  };
  children: ReactNode;
  testID?: string;
};

/** Unified monochrome Layer-2 KPI + Trend/Heatmap surface (`bg-card rounded-2xl`, zero nested boxes). */
export function FootprintAnalyticsSurface({
  kpis,
  chartTitle,
  chartModeControl,
  chartSelection,
  children,
  testID,
}: FootprintAnalyticsSurfaceProps) {
  return (
    <View className="gap-4 rounded-2xl border-continuous bg-card p-4" testID={testID}>
      <View className="flex-row gap-3">
        {kpis.map((kpi) => (
          <View className="min-w-0 flex-1 gap-0.5" key={kpi.id} testID={kpi.testID}>
            <Typography.Caption
              emphasis={kpi.emphasized ? 'medium' : undefined}
              numberOfLines={1}
              tone={kpi.emphasized ? 'default' : 'muted'}
            >
              {kpi.label}
            </Typography.Caption>
            <Typography.SubsectionTitle format="numeric" numberOfLines={1}>
              {kpi.value}
            </Typography.SubsectionTitle>
          </View>
        ))}
      </View>

      <View className="gap-3 border-t border-border-subtle pt-4">
        <Inline gap="item" justify="between">
          <Typography.Caption emphasis="medium" fit="remaining" tone="default">
            {chartTitle}
          </Typography.Caption>
          {chartModeControl}
        </Inline>

        {chartSelection ? (
          <View
            accessibilityLiveRegion="polite"
            className="flex-row items-center justify-between gap-2 border-t border-border-subtle pt-2.5"
          >
            <ContentStack gap="detail" size="remaining">
              <Typography.Compact emphasis="medium" numberOfLines={1}>
                {chartSelection.label}
              </Typography.Compact>
              <Typography.Caption format="numeric" numberOfLines={1}>
                {chartSelection.value}
              </Typography.Caption>
            </ContentStack>
            <Inline gap="tight">
              {chartSelection.actionLabel && chartSelection.onAction ? (
                <Button
                  onPress={chartSelection.onAction}
                  size="xs"
                  variant="ghost"
                  testID="footprint-trend-selection-action"
                >
                  <Button.Label>{chartSelection.actionLabel}</Button.Label>
                  <Glyph icon={ChevronRightIcon} size="caption" tone="muted" />
                </Button>
              ) : null}
              <Button
                accessibilityLabel={chartSelection.clearLabel}
                icon={<XIcon />}
                onPress={chartSelection.onClear}
                size="xs"
                variant="ghost"
              />
            </Inline>
          </View>
        ) : null}

        {children}
      </View>
    </View>
  );
}

export type FootprintBreakdownRowItem = {
  id: string;
  label: string;
  caption?: string | null;
  value: string;
  shareLabel: string;
  ratio: number;
  selected: boolean;
  accessibilityLabel: string;
  onPress: () => void;
  testID?: string;
};

export type FootprintBreakdownCardProps = {
  title: string;
  hint?: string;
  dimensionControl: ReactNode;
  items: readonly FootprintBreakdownRowItem[];
  emptyLabel: string;
  testID?: string;
};

/** Interactive Layer-2 monochrome inset breakdown where tapping any row toggles live cross-filtering. */
export function FootprintBreakdownCard({
  title,
  hint,
  dimensionControl,
  items,
  emptyLabel,
  testID,
}: FootprintBreakdownCardProps) {
  return (
    <View className="gap-3" testID={testID}>
      <Inline gap="item" justify="between">
        <Typography.Body emphasis="strong" fit="remaining">
          {title}
        </Typography.Body>
        {hint ? <Typography.Caption>{hint}</Typography.Caption> : null}
      </Inline>

      {dimensionControl}

      <View
        className={cn(
          'gap-1 overflow-hidden bg-card',
          pressSurface.card.outerRadiusClassName,
          pressSurface.card.containerPaddingClassName,
        )}
      >
        {items.length === 0 ? (
          <View className="px-4 py-6">
            <Typography.Caption align="center">{emptyLabel}</Typography.Caption>
          </View>
        ) : (
          items.map((item, index) => (
            <View className={cn(index > 0 && 'border-t border-border-subtle pt-1')} key={item.id}>
              <TactilePressable
                accessibilityLabel={item.accessibilityLabel}
                accessibilityRole="button"
                accessibilityState={{ selected: item.selected }}
                className={cn(
                  pressSurface.card.itemRadiusClassName,
                  item.selected ? 'bg-secondary/70' : 'active:bg-secondary/50',
                )}
                contentClassName="gap-2 px-3 py-2.5"
                onPress={() => {
                  triggerHaptic('selection');
                  item.onPress();
                }}
                scaleTo={0.99}
                testID={item.testID}
              >
                <Inline gap="item" justify="between">
                  <Inline gap="snug" size="remaining">
                    {item.selected ? (
                      <Glyph icon={CheckIcon} size="caption" tone="default" />
                    ) : null}
                    <Typography.Compact
                      emphasis={item.selected ? 'strong' : 'medium'}
                      fit="remaining"
                      numberOfLines={1}
                    >
                      {item.label}
                    </Typography.Compact>
                  </Inline>
                  <Inline gap="compact">
                    <Typography.Compact emphasis="medium" format="numeric">
                      {item.value}
                    </Typography.Compact>
                    <Typography.Caption format="numeric">{item.shareLabel}</Typography.Caption>
                  </Inline>
                </Inline>

                {item.caption ? (
                  <Typography.Caption numberOfLines={1}>{item.caption}</Typography.Caption>
                ) : null}

                <View className="h-1.5 overflow-hidden rounded-full bg-secondary">
                  <View
                    className={cn(
                      'h-full rounded-full',
                      item.selected ? 'bg-foreground' : 'bg-usage-level-3',
                    )}
                    style={{
                      width: `${Math.max(item.ratio > 0 ? 4 : 0, Math.min(100, item.ratio * 100))}%`,
                    }}
                  />
                </View>
              </TactilePressable>
            </View>
          ))
        )}
      </View>
    </View>
  );
}

export type FootprintQuietLinkProps = {
  label: string;
  detail?: string;
  onPress: () => void;
  testID?: string;
};

/** Quiet Layer-3 drill-down row carrying active filters to call records or deep performance views. */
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
