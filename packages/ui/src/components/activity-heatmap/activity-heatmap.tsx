import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { useRef } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { triggerHaptic } from '../../haptics';
import { ContentStack, Inline } from '../../layout/content-stack';
import { cn } from '../../utils';
import { Button } from '../button';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';

export type ActivityHeatmapIntensity = 0 | 1 | 2 | 3 | 4;

export type ActivityHeatmapCellItem = {
  date: string;
  count: number;
  level: ActivityHeatmapIntensity;
  dayOfWeek: number;
  isInRange: boolean;
  isToday?: boolean;
};

export type ActivityHeatmapWeekItem = {
  weekIndex: number;
  monthLabel?: string | null;
  cells: readonly ActivityHeatmapCellItem[];
};

export type ActivityHeatmapSelection = {
  date: string;
  dateLabel: string;
  countLabel: string;
  actionLabel?: string;
  onAction?: () => void;
};

export type ActivityHeatmapProps = {
  weeks: readonly ActivityHeatmapWeekItem[];
  /** 7 short weekday labels ordered Sun..Sat; rows 1, 3, and 5 are displayed to avoid crowding. */
  weekdayLabels: readonly [string, string, string, string, string, string, string];
  selectedDate?: string;
  selection?: ActivityHeatmapSelection;
  onSelectDate: (cell: ActivityHeatmapCellItem | undefined) => void;
  formatCellAccessibilityLabel: (cell: ActivityHeatmapCellItem) => string;
  legendLabels: {
    less: string;
    more: string;
    hint: string;
    clear: string;
  };
  accessibilityLabel: string;
  testID?: string;
};

const LEVEL_CLASSES: Record<ActivityHeatmapIntensity, string> = {
  0: 'bg-secondary',
  1: 'bg-usage-level-1',
  2: 'bg-usage-level-2',
  3: 'bg-usage-level-3',
  4: 'bg-usage-level-4',
};

const CELL_SIZE_PX = 12;
const CELL_GAP_PX = 4;
const WEEK_STEP_PX = CELL_SIZE_PX + CELL_GAP_PX;
const VISIBLE_WEEKDAY_INDICES = [1, 3, 5] as const;
const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const LEGEND_LEVELS: readonly ActivityHeatmapIntensity[] = [0, 1, 2, 3, 4];

/**
 * 52-week scrollable monochrome-plus-primary-step activity heatmap.
 * Consumes `usage-level-1..4` and `secondary` tokens exclusively for light/dark parity.
 */
export function ActivityHeatmap({
  weeks,
  weekdayLabels,
  selectedDate,
  selection,
  onSelectDate,
  formatCellAccessibilityLabel,
  legendLabels,
  accessibilityLabel,
  testID,
}: ActivityHeatmapProps) {
  const scrollRef = useRef<ScrollView>(null);
  const hasScrolledToEndRef = useRef(false);

  const handleContentSizeChange = (contentWidth: number) => {
    if (weeks.length === 0 || contentWidth <= 0 || hasScrolledToEndRef.current) return;
    hasScrolledToEndRef.current = true;
    scrollRef.current?.scrollToEnd({ animated: false });
  };

  return (
    <ContentStack gap="item" testID={testID}>
      <View accessibilityLabel={accessibilityLabel} className="flex-row items-start gap-2">
        <View className="pt-6" importantForAccessibility="no-hide-descendants">
          <View className="gap-2 py-2.5">
            {VISIBLE_WEEKDAY_INDICES.map((dayIndex) => (
              <View className="h-6 justify-center" key={WEEKDAY_KEYS[dayIndex]}>
                <Typography.Caption numberOfLines={1}>{weekdayLabels[dayIndex]}</Typography.Caption>
              </View>
            ))}
          </View>
        </View>

        <ScrollView
          ref={scrollRef}
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          onContentSizeChange={handleContentSizeChange}
          contentContainerClassName="pb-1 pr-8"
        >
          <View className="gap-1">
            <View className="relative h-5" importantForAccessibility="no-hide-descendants">
              {weeks.map((week, colIndex) => {
                if (!week.monthLabel) return null;
                if (colIndex === 0 && (weeks[1]?.monthLabel || weeks[2]?.monthLabel)) return null;
                return (
                  <View
                    className="absolute inset-y-0 justify-center"
                    key={week.weekIndex}
                    pointerEvents="none"
                    style={{ left: colIndex * WEEK_STEP_PX }}
                  >
                    <Typography.Caption numberOfLines={1}>{week.monthLabel}</Typography.Caption>
                  </View>
                );
              })}
            </View>
            <View className="flex-row gap-1">
              {weeks.map((week) => (
                <View className="w-3 gap-1" key={week.weekIndex}>
                  {week.cells.map((cell) => {
                    if (!cell.isInRange) {
                      return (
                        <View
                          className="size-3 rounded-xs opacity-0"
                          key={cell.date}
                          pointerEvents="none"
                        />
                      );
                    }
                    const isSelected = selectedDate === cell.date;
                    return (
                      <Pressable
                        accessibilityLabel={formatCellAccessibilityLabel(cell)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        className={cn(
                          'size-3 rounded-xs border-continuous',
                          LEVEL_CLASSES[cell.level],
                          isSelected
                            ? 'border border-foreground'
                            : cell.isToday
                              ? 'border border-border-selected'
                              : undefined,
                        )}
                        hitSlop={4}
                        key={cell.date}
                        onPress={() => {
                          triggerHaptic('selection');
                          onSelectDate(isSelected ? undefined : cell);
                        }}
                        testID={testID ? `${testID}-cell-${cell.date}` : undefined}
                      />
                    );
                  })}
                </View>
              ))}
            </View>
          </View>
        </ScrollView>
      </View>

      {selection ? (
        <View
          accessibilityLiveRegion="polite"
          className="flex-row items-center justify-between gap-2 rounded-2xl border border-border-subtle bg-secondary px-3 py-2"
          testID={testID ? `${testID}-tooltip` : undefined}
        >
          <ContentStack gap="detail" size="remaining">
            <Typography.Compact emphasis="medium" numberOfLines={1}>
              {selection.dateLabel}
            </Typography.Compact>
            <Typography.Caption format="numeric" numberOfLines={1}>
              {selection.countLabel}
            </Typography.Caption>
          </ContentStack>
          <Inline gap="tight">
            {selection.actionLabel && selection.onAction ? (
              <Button
                onPress={selection.onAction}
                size="xs"
                variant="ghost"
                testID={testID ? `${testID}-tooltip-action` : undefined}
              >
                <Button.Label>{selection.actionLabel}</Button.Label>
                <Glyph icon={ChevronRightIcon} size="caption" tone="muted" />
              </Button>
            ) : null}
            <Button
              accessibilityLabel={legendLabels.clear}
              icon={<XIcon />}
              onPress={() => onSelectDate(undefined)}
              size="xs"
              variant="ghost"
            />
          </Inline>
        </View>
      ) : (
        <Inline gap="item" justify="between" wrap>
          <Typography.Caption fit="shrink">{legendLabels.hint}</Typography.Caption>
          <Inline gap="snug">
            <Typography.Caption>{legendLabels.less}</Typography.Caption>
            <Inline gap="tight">
              {LEGEND_LEVELS.map((level) => (
                <View
                  className={cn('size-2.5 rounded-xs border-continuous', LEVEL_CLASSES[level])}
                  key={level}
                />
              ))}
            </Inline>
            <Typography.Caption>{legendLabels.more}</Typography.Caption>
          </Inline>
        </Inline>
      )}
    </ContentStack>
  );
}
