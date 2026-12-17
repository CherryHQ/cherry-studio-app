import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { Pressable, ScrollView, View } from 'react-native';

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

function SlideSurface({ slide }: { slide: ReportStorySlideItem }) {
  return (
    <View className="flex-1 overflow-hidden rounded-3xl border border-border-subtle border-continuous bg-card">
      <ScrollView
        contentContainerClassName="flex-grow justify-between gap-5 p-6"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
      >
        <ContentStack gap="item">
          <ContentStack gap="compact">
            <Inline gap="compact">
              <View
                className={cn('size-2 shrink-0 rounded-full', ACCENT_BAR_BY_KIND[slide.kind])}
              />
              <Typography.Caption emphasis="medium" fit="remaining" numberOfLines={1}>
                {slide.eyebrow}
              </Typography.Caption>
            </Inline>

            <ContentStack gap="snug">
              <Typography.SectionTitle numberOfLines={3}>{slide.headline}</Typography.SectionTitle>
              {slide.subheadline ? (
                <Typography.Description numberOfLines={2}>
                  {slide.subheadline}
                </Typography.Description>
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
          </ContentStack>

          {slide.metrics.length > 0 ? (
            <View className="flex-row flex-wrap gap-x-4 gap-y-3 border-t border-border-subtle pt-4">
              {slide.metrics.map((metric) => (
                <View className="min-w-0 flex-1 basis-[42%] gap-0.5" key={metric.id}>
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

        <View className="gap-1.5 border-t border-border-subtle pt-4">
          <Typography.Compact>{slide.body}</Typography.Compact>
          {slide.footnote ? <Typography.Caption>{slide.footnote}</Typography.Caption> : null}
        </View>
      </ScrollView>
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
      {count > 1 ? (
        <View
          accessibilityLabel={labels.page(activeIndex + 1, count)}
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 1, max: count, now: activeIndex + 1 }}
          className="flex-row gap-1.5"
          testID={testID ? `${testID}-progress` : undefined}
        >
          {slides.map((slide, slidePosition) => (
            <Pressable
              accessibilityLabel={labels.page(slidePosition + 1, count)}
              accessibilityRole="button"
              className="flex-1 py-1"
              hitSlop={6}
              key={slide.id}
              onPress={() => {
                if (slidePosition === activeIndex) return;
                triggerHaptic('selection');
                onIndexChange(slidePosition);
              }}
            >
              <View
                className={cn(
                  'h-1 rounded-full',
                  slidePosition <= activeIndex ? 'bg-foreground' : 'bg-secondary',
                )}
              />
            </Pressable>
          ))}
        </View>
      ) : null}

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
          renderItem={(slide) => <SlideSurface slide={slide} />}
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
      <View className="gap-6 rounded-3xl border border-border-subtle border-continuous bg-card p-6">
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

        <View className="flex-row flex-wrap gap-x-4 gap-y-4 border-t border-border-subtle pt-5">
          {heroStats.map((stat) => (
            <View className="min-w-0 flex-1 basis-[28%] gap-0.5" key={stat.id}>
              <Typography.Caption numberOfLines={1}>{stat.label}</Typography.Caption>
              <Typography.SectionTitle format="numeric" numberOfLines={1}>
                {stat.value}
              </Typography.SectionTitle>
              {stat.detail ? (
                <Typography.Caption numberOfLines={1}>{stat.detail}</Typography.Caption>
              ) : null}
            </View>
          ))}
        </View>

        {slides.slice(1).map((slide) => (
          <View className="gap-2.5 border-t border-border-subtle pt-5" key={slide.id}>
            <Inline gap="compact">
              <View className={cn('size-2 rounded-full', ACCENT_BAR_BY_KIND[slide.kind])} />
              <Typography.Caption emphasis="medium">{slide.eyebrow}</Typography.Caption>
            </Inline>
            <Typography.Heading>{slide.headline}</Typography.Heading>
            <Typography.Compact>{slide.body}</Typography.Compact>
            {slide.metrics.length > 0 ? (
              <View className="flex-row flex-wrap gap-x-5 gap-y-2 pt-1">
                {slide.metrics.map((metric) => (
                  <ContentStack gap="detail" key={metric.id}>
                    <Typography.Caption>{metric.label}</Typography.Caption>
                    <Typography.Compact emphasis="strong" format="numeric">
                      {metric.value}
                    </Typography.Compact>
                  </ContentStack>
                ))}
              </View>
            ) : null}
          </View>
        ))}

        {footnote ? (
          <View className="border-t border-border-subtle pt-4">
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
