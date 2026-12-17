import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { ScrollView, View } from 'react-native';

import { triggerHaptic } from '../../haptics';
import { ContentStack, Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { Button } from '../button';
import { CardStack } from '../card-stack';
import { Badge } from '../chip/badge';
import { Typography } from '../typography';

export type ReportStoryMetricItem = {
  id: string;
  label: string;
  value: string;
  detail?: string;
};

export type ReportStorySlideItem = {
  id: string;
  kind: 'cover' | 'rhythm' | 'creations' | 'insight';
  eyebrow: string;
  headline: string;
  subheadline?: string;
  badge?: string;
  metrics: readonly ReportStoryMetricItem[];
  body: string;
  footnote?: string;
};

export type ReportStoryCardProps = {
  slides: readonly ReportStorySlideItem[];
  index: number;
  onIndexChange: (index: number) => void;
  labels: {
    previous: string;
    next: string;
    page: (current: number, total: number) => string;
  };
  testID?: string;
};

export type ReportStoryPosterProps = {
  eyebrow: string;
  title: string;
  subtitle: string;
  dateRange: string;
  personaBadge: string;
  heroStats: readonly ReportStoryMetricItem[];
  slides: readonly ReportStorySlideItem[];
  footnote?: string;
  testID?: string;
};

const ACCENT_BAR_BY_KIND: Record<ReportStorySlideItem['kind'], string> = {
  cover: 'bg-usage-level-4',
  rhythm: 'bg-usage-level-3',
  creations: 'bg-usage-level-2',
  insight: 'bg-foreground',
};

function SlideSurface({
  slide,
  pageCaption,
}: {
  slide: ReportStorySlideItem;
  pageCaption?: string;
}) {
  return (
    <View className="flex-1 justify-between gap-4 rounded-3xl border border-border-subtle border-continuous bg-card p-5">
      <ContentStack gap="item">
        <Inline gap="item" justify="between">
          <Inline gap="compact" size="remaining">
            <View className={cn('h-2 w-2 rounded-full', ACCENT_BAR_BY_KIND[slide.kind])} />
            <Typography.Caption emphasis="medium" numberOfLines={1}>
              {slide.eyebrow}
            </Typography.Caption>
          </Inline>
          {pageCaption ? (
            <Typography.Caption format="numeric">{pageCaption}</Typography.Caption>
          ) : null}
        </Inline>

        <ContentStack gap="snug">
          <Typography.SectionTitle numberOfLines={3}>{slide.headline}</Typography.SectionTitle>
          {slide.subheadline ? (
            <Typography.Description numberOfLines={2}>{slide.subheadline}</Typography.Description>
          ) : null}
        </ContentStack>

        {slide.badge ? (
          <Inline>
            <Badge
              accessible
              label={slide.badge}
              tone={slide.kind === 'cover' ? 'positive' : 'neutral'}
            />
          </Inline>
        ) : null}

        {slide.metrics.length > 0 ? (
          <View className="flex-row flex-wrap gap-2.5 pt-1">
            {slide.metrics.map((metric) => (
              <View
                className="min-w-0 flex-1 basis-[44%] gap-1 rounded-2xl border border-border-subtle border-continuous bg-secondary px-3 py-2.5"
                key={metric.id}
              >
                <Typography.Caption numberOfLines={1}>{metric.label}</Typography.Caption>
                <Typography.Heading format="numeric" numberOfLines={1}>
                  {metric.value}
                </Typography.Heading>
                {metric.detail ? (
                  <Typography.Caption numberOfLines={1}>{metric.detail}</Typography.Caption>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}
      </ContentStack>

      <ContentStack gap="compact">
        <Typography.Body>{slide.body}</Typography.Body>
        {slide.footnote ? <Typography.Caption>{slide.footnote}</Typography.Caption> : null}
      </ContentStack>
    </View>
  );
}

/** Swipeable editorial Wrapped-style report deck built on CherryUI CardStack. */
function ReportStoryCardRoot({
  slides,
  index,
  onIndexChange,
  labels,
  testID,
}: ReportStoryCardProps) {
  const count = slides.length;
  const activeIndex = count > 0 ? ((index % count) + count) % count : 0;

  const step = (delta: number) => {
    if (count <= 1) return;
    triggerHaptic('selection');
    onIndexChange((activeIndex + delta + count) % count);
  };

  return (
    <ContentStack gap="item" size="fill" testID={testID}>
      <View className="min-h-96 flex-1">
        <CardStack
          index={activeIndex}
          items={slides}
          labels={labels}
          layout="fill"
          onIndexChange={(next) => {
            triggerHaptic('selection');
            onIndexChange(next);
          }}
          renderItem={(slide) => {
            const slidePosition = slides.indexOf(slide) + 1;
            return (
              <SlideSurface
                pageCaption={
                  count > 1 && slidePosition > 0 ? labels.page(slidePosition, count) : undefined
                }
                slide={slide}
              />
            );
          }}
          surface="none"
        />
      </View>

      {count > 1 ? (
        <Inline gap="item" justify="between">
          <Button
            accessibilityLabel={labels.previous}
            icon={<ChevronLeftIcon />}
            onPress={() => step(-1)}
            size="sm"
            variant="secondary"
            testID={testID ? `${testID}-previous` : undefined}
          />
          <Typography.Caption format="numeric">
            {labels.page(activeIndex + 1, count)}
          </Typography.Caption>
          <Button
            accessibilityLabel={labels.next}
            icon={<ChevronRightIcon />}
            onPress={() => step(1)}
            size="sm"
            variant="secondary"
            testID={testID ? `${testID}-next` : undefined}
          />
        </Inline>
      ) : null}
    </ContentStack>
  );
}

/** Vertical editorial long-poster preview mirroring the exported share poster. */
function ReportStoryPoster({
  eyebrow,
  title,
  subtitle,
  dateRange,
  personaBadge,
  heroStats,
  slides,
  footnote,
  testID,
}: ReportStoryPosterProps) {
  return (
    <ScrollView
      contentContainerClassName="gap-4 pb-4"
      showsVerticalScrollIndicator={false}
      testID={testID}
    >
      <View className="gap-5 rounded-3xl border border-border border-continuous bg-card p-5">
        <ContentStack gap="compact">
          <Inline gap="item" justify="between" wrap>
            <Typography.Caption emphasis="medium">{eyebrow}</Typography.Caption>
            <Typography.Caption format="numeric">{dateRange}</Typography.Caption>
          </Inline>
          <Typography.Title>{title}</Typography.Title>
          <Typography.Description>{subtitle}</Typography.Description>
          <Inline>
            <Badge accessible label={personaBadge} tone="positive" />
          </Inline>
        </ContentStack>

        <View className="flex-row flex-wrap gap-2.5">
          {heroStats.map((stat) => (
            <View
              className="min-w-0 flex-1 basis-[28%] gap-1 rounded-2xl border border-border-subtle border-continuous bg-secondary px-3 py-2.5"
              key={stat.id}
            >
              <Typography.Caption numberOfLines={1}>{stat.label}</Typography.Caption>
              <Typography.Heading format="numeric" numberOfLines={1}>
                {stat.value}
              </Typography.Heading>
              {stat.detail ? (
                <Typography.Caption numberOfLines={1}>{stat.detail}</Typography.Caption>
              ) : null}
            </View>
          ))}
        </View>

        {slides.slice(1).map((slide) => (
          <View className="gap-2.5 border-t border-border-subtle pt-4" key={slide.id}>
            <Inline gap="compact">
              <View className={cn('h-2 w-2 rounded-full', ACCENT_BAR_BY_KIND[slide.kind])} />
              <Typography.Caption emphasis="medium">{slide.eyebrow}</Typography.Caption>
            </Inline>
            <Typography.Heading>{slide.headline}</Typography.Heading>
            <Typography.Compact>{slide.body}</Typography.Compact>
            {slide.metrics.length > 0 ? (
              <Inline gap="group" wrap>
                {slide.metrics.map((metric) => (
                  <ContentStack gap="detail" key={metric.id}>
                    <Typography.Caption>{metric.label}</Typography.Caption>
                    <Typography.Compact emphasis="strong" format="numeric">
                      {metric.value}
                    </Typography.Compact>
                  </ContentStack>
                ))}
              </Inline>
            ) : null}
          </View>
        ))}

        {footnote ? (
          <View className="border-t border-border-subtle pt-3">
            <Typography.Caption>{footnote}</Typography.Caption>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

export const ReportStoryCard = Object.assign(ReportStoryCardRoot, {
  Poster: ReportStoryPoster,
});
