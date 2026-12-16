import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import XIcon from '@cherrystudio/app-icons/icons/x';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Inline } from '../../layout/content-stack';
import { BarChart, type BarChartProps } from '../bar-chart';
import { barColors, type ChartSeries } from '../bar-chart/series';
import { Button } from '../button';
import { InfoPopover } from '../info-popover';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

type TrendProps = {
  title: string;
  showTotal?: boolean;
  picker: ReactNode;
  selection?: { label: string; value: string; clearLabel: string; onClear: () => void };
  legend?: readonly { series: ChartSeries; label: string }[];
  children: ReactNode;
};

export function Trend({ title, showTotal, picker, selection, legend, children }: TrendProps) {
  return (
    <View className="gap-4 rounded-3xl border-continuous bg-card p-5">
      <Inline gap="item" justify="between" wrap>
        {showTotal ? (
          <Text className="font-semibold text-4xl text-foreground tabular-nums">{title}</Text>
        ) : (
          <Typography.Body emphasis="medium" format="numeric">
            {title}
          </Typography.Body>
        )}
        {picker}
      </Inline>
      <View className="min-h-8 flex-row flex-wrap items-center justify-between gap-2">
        {selection ? (
          <>
            <Typography.Caption>{selection.label}</Typography.Caption>
            <Inline gap="compact" size="compress">
              <Typography.Caption align="right" emphasis="medium" fit="shrink" tone="default">
                {selection.value}
              </Typography.Caption>
              <Button
                size="xs"
                variant="ghost"
                icon={<XIcon />}
                accessibilityLabel={selection.clearLabel}
                onPress={selection.onClear}
              />
            </Inline>
          </>
        ) : legend ? (
          <Inline gap="group" wrap>
            {legend.map(({ series, label }) => (
              <Inline key={series} gap="snug">
                <View className={`size-1.5 rounded-full ${barColors[series]}`} />
                <Typography.Caption>{label}</Typography.Caption>
              </Inline>
            ))}
          </Inline>
        ) : null}
      </View>
      {children}
    </View>
  );
}

type PlotProps = Omit<BarChartProps, 'height'> & {
  summary?: { value: string; unit: string };
  separated?: boolean;
};

export function Plot({ summary, separated, ...props }: PlotProps) {
  return (
    <View className={separated ? 'gap-4 border-t border-border-subtle pt-5' : 'gap-4'}>
      {summary ? (
        <Inline align="baseline" gap="item" justify="between">
          <Typography.SectionTitle fit="shrink" format="numeric">
            {summary.value}
          </Typography.SectionTitle>
          <Typography.Caption>{summary.unit}</Typography.Caption>
        </Inline>
      ) : null}
      <BarChart {...props} height={summary ? 112 : 184} />
    </View>
  );
}

type TotalsProps = {
  rows: readonly (readonly [string, string])[];
  info: { accessibilityLabel: string; text: string; label: string };
  amounts?: readonly { id: string; value: string }[];
};
export function Totals({ rows, info, amounts }: TotalsProps) {
  return (
    <View className="gap-1 px-1">
      {rows.map(([label, amount]) => (
        <View className="min-h-9 flex-row items-center justify-between gap-4" key={label}>
          <Typography.Description fit="remaining">{label}</Typography.Description>
          <Text className="max-w-[60%] shrink text-right font-medium text-base text-foreground tabular-nums">
            {amount}
          </Text>
        </View>
      ))}
      <Inline gap="group" justify="between">
        <InfoPopover accessibilityLabel={info.accessibilityLabel} text={info.text}>
          <View className="min-h-9 flex-row items-center gap-1.5">
            <Typography.Description>{info.label}</Typography.Description>
            <Glyph icon={InfoIcon} size="caption" tone="muted" />
          </View>
        </InfoPopover>
        {amounts?.length ? (
          <View className="min-w-0 max-w-[60%] shrink items-end gap-1">
            {amounts.map(({ id, value }) => (
              <Typography.Body align="right" emphasis="medium" format="numeric" key={id}>
                {value}
              </Typography.Body>
            ))}
          </View>
        ) : null}
      </Inline>
    </View>
  );
}

export function DetailsLink({
  label,
  value,
  onPress,
}: {
  label: string;
  value: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="min-h-14 flex-row items-center justify-between gap-3 border-t border-border-subtle px-1 py-3"
    >
      <Typography.Compact fit="remaining">{label}</Typography.Compact>
      <Inline gap="snug">
        <Typography.Caption>{value}</Typography.Caption>
        <Glyph icon={ChevronRightIcon} tone="muted" />
      </Inline>
    </Pressable>
  );
}
