import InfoIcon from '@cherrystudio/app-icons/icons/info';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Inline, ContentStack } from '../../layout/content-stack';
import type { ChartSeries } from '../bar-chart/series';
import { InfoPopover } from '../info-popover';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { Composition } from './composition';
import { Amount, Column, Columns, Figure, PairTrack, Value } from './details';
import {
  FootprintAnalyticsSurface,
  FootprintBreakdownCard,
  FootprintFilterBar,
  FootprintPulseHeader,
  FootprintQuietLink,
} from './footprint';
import { Ranking, Samples } from './ranking';
import { Records, RecordHeader, RecordFooter, RecordRow, DisclosureRow } from './records';
import {
  Page,
  Controls,
  Content,
  Calendar,
  Period,
  Filter,
  FilterNotice,
  FooterValue,
} from './report';
import { Trend, Plot, Totals, DetailsLink } from './trend';

function Group({ children }: { children: ReactNode }) {
  return <View className="gap-5 px-1">{children}</View>;
}

function Heading({
  title,
  info,
}: {
  title: string;
  info: { accessibilityLabel: string; text: string };
}) {
  return (
    <Inline gap="item" justify="between">
      <Typography.Body emphasis="strong">{title}</Typography.Body>
      <InfoPopover {...info}>
        <View className="size-8 items-center justify-center">
          <Glyph icon={InfoIcon} tone="muted" />
        </View>
      </InfoPopover>
    </Inline>
  );
}

type Metric = { id: string; label: string; value: string; unit: string; caption: string };
function Metrics({ header, items }: { header: ReactNode; items: readonly Metric[] }) {
  return (
    <View className="gap-6 rounded-3xl border-continuous bg-card p-5">
      {header}
      <Inline align="stretch" gap="section" wrap>
        {items.map((item) => (
          <View className="min-w-0 flex-1 basis-[40%] gap-2" key={item.id}>
            <Typography.Caption>{item.label}</Typography.Caption>
            <ContentStack gap="tight">
              <Typography.Title format="numeric">{item.value}</Typography.Title>
              <Typography.Caption>{item.unit}</Typography.Caption>
            </ContentStack>
            <Typography.Caption>{item.caption}</Typography.Caption>
          </View>
        ))}
      </Inline>
    </View>
  );
}

export const Analytics = {
  /** Keep the legend, composition and plotted segments on the same palette. */
  series: { primary: 1, secondary: 2, comparison: 3, unclassified: 5 } as const satisfies Record<
    string,
    ChartSeries
  >,
  Records,
  RecordHeader,
  RecordFooter,
  RecordRow,
  DisclosureRow,
  Page,
  Controls,
  Content,
  Calendar,
  Period,
  Filter,
  FilterNotice,
  FooterValue,
  Group,
  Heading,
  Trend,
  Plot,
  Totals,
  DetailsLink,
  Ranking,
  Composition,
  Metrics,
  Samples,
  Figure,
  PairTrack,
  Columns,
  Column,
  Value,
  Amount,
  FootprintPulseHeader,
  FootprintFilterBar,
  FootprintAnalyticsSurface,
  FootprintBreakdownCard,
  FootprintQuietLink,
} as const;
