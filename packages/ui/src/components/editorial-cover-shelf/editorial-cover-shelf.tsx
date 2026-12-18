import { ScrollView, Text, View } from 'react-native';
import Svg, { Circle, Path, Polyline, Rect } from 'react-native-svg';

import { triggerHaptic } from '../../haptics';
import { cn } from '../../utils';
import { type ThemeColorName, useThemeColor } from '../../utils/use-theme-color';
import { TactilePressable } from '../tactile-pressable';

export type EditorialCoverTone = 'inverted' | 'pulse' | 'paper' | 'archive';

export type EditorialCoverItem = {
  id: string;
  issueTag: string;
  headline: string;
  statLine: string;
  actionLabel: string;
  tone: EditorialCoverTone;
  sparkline: readonly number[];
  visualKind?: 'bars' | 'line';
  accessibilityLabel: string;
  onPress: () => void;
  testID?: string;
};

export type EditorialCoverShelfProps = {
  items: readonly EditorialCoverItem[];
  accessibilityLabel: string;
  testID?: string;
};

const COVER_WIDTH = 240;
const COVER_GAP = 12;
const SPARKLINE_WIDTH = 200;
const SPARKLINE_HEIGHT = 38;

const TONE_STYLES: Record<
  EditorialCoverTone,
  {
    surface: string;
    eyebrow: string;
    headline: string;
    stat: string;
    pill: string;
    pillText: string;
    visualToken: ThemeColorName;
    mutedToken: ThemeColorName;
    arrowToken: ThemeColorName;
  }
> = {
  inverted: {
    surface: 'bg-foreground border border-foreground',
    eyebrow: 'text-background/70',
    headline: 'text-background',
    stat: 'text-background/75',
    pill: 'bg-background/15',
    pillText: 'text-background',
    visualToken: 'background',
    mutedToken: 'muted-foreground',
    arrowToken: 'background',
  },
  pulse: {
    surface: 'bg-success-subtle border border-success-border',
    eyebrow: 'text-success-subtle-foreground/80',
    headline: 'text-success-subtle-foreground',
    stat: 'text-success-subtle-foreground/80',
    pill: 'bg-background/75 border border-success-border',
    pillText: 'text-success-subtle-foreground',
    visualToken: 'success',
    mutedToken: 'success-border',
    arrowToken: 'success-subtle-foreground',
  },
  paper: {
    surface: 'bg-card border border-border',
    eyebrow: 'text-muted-foreground',
    headline: 'text-foreground',
    stat: 'text-muted-foreground',
    pill: 'bg-secondary',
    pillText: 'text-foreground',
    visualToken: 'foreground',
    mutedToken: 'border-strong',
    arrowToken: 'foreground',
  },
  archive: {
    surface: 'bg-secondary border border-border-strong',
    eyebrow: 'text-muted-foreground',
    headline: 'text-foreground',
    stat: 'text-muted-foreground',
    pill: 'bg-card border border-border-subtle',
    pillText: 'text-foreground',
    visualToken: 'usage-level-4',
    mutedToken: 'border-strong',
    arrowToken: 'foreground',
  },
};

function CoverSparkline({
  values,
  visualKind,
  strokeColor,
  mutedColor,
}: {
  values: readonly number[];
  visualKind: 'bars' | 'line';
  strokeColor: string;
  mutedColor: string;
}) {
  const safeValues =
    values.length > 0 ? values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0)) : [0, 0, 0, 0];
  const max = Math.max(...safeValues, 0);

  if (visualKind === 'line' && safeValues.length >= 2) {
    const padX = 4;
    const padY = 6;
    const usableW = SPARKLINE_WIDTH - padX * 2;
    const usableH = SPARKLINE_HEIGHT - padY * 2;
    const points = safeValues.map((value, index) => {
      const x = padX + (usableW * index) / (safeValues.length - 1);
      const ratio = max > 0 ? value / max : 0.15;
      const y = SPARKLINE_HEIGHT - padY - ratio * usableH;
      return { x, y };
    });
    const last = points[points.length - 1]!;
    return (
      <Svg
        height={SPARKLINE_HEIGHT}
        viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`}
        width="100%"
      >
        <Polyline
          fill="none"
          points={points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')}
          stroke={max > 0 ? strokeColor : mutedColor}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
        />
        <Circle cx={last.x} cy={last.y} fill={max > 0 ? strokeColor : mutedColor} r={3} />
      </Svg>
    );
  }

  const count = safeValues.length;
  const gap = count > 10 ? 4 : 6;
  const barWidth = Math.max(3, (SPARKLINE_WIDTH - gap * (count - 1)) / count);
  return (
    <Svg
      height={SPARKLINE_HEIGHT}
      viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`}
      width="100%"
    >
      {safeValues.map((value, index) => {
        const height =
          max > 0 && value > 0 ? Math.max(5, (value / max) * (SPARKLINE_HEIGHT - 4)) : 3;
        const x = index * (barWidth + gap);
        const y = SPARKLINE_HEIGHT - height;
        return (
          <Rect
            fill={value > 0 ? strokeColor : mutedColor}
            height={height}
            key={x}
            opacity={value > 0 ? 0.92 : 0.35}
            rx={2}
            width={barWidth}
            x={x}
            y={y}
          />
        );
      })}
    </Svg>
  );
}

function EditorialCoverCard({ item }: { item: EditorialCoverItem }) {
  const styles = TONE_STYLES[item.tone];
  const [strokeColor, mutedColor, arrowColor] = useThemeColor([
    styles.visualToken,
    styles.mutedToken,
    styles.arrowToken,
  ]);

  return (
    <TactilePressable
      accessibilityLabel={item.accessibilityLabel}
      accessibilityRole="button"
      className={cn('w-60 overflow-hidden rounded-3xl border-continuous', styles.surface)}
      contentClassName="justify-between gap-4 p-5"
      onPress={() => {
        triggerHaptic('selection');
        item.onPress();
      }}
      scaleTo={0.98}
      testID={item.testID}
    >
      <View className="gap-2">
        <Text
          className={cn('font-medium text-xs uppercase tracking-wider', styles.eyebrow)}
          numberOfLines={1}
        >
          {item.issueTag}
        </Text>
        <Text className={cn('font-semibold text-xl', styles.headline)} numberOfLines={2}>
          {item.headline}
        </Text>
      </View>

      <View importantForAccessibility="no-hide-descendants">
        <CoverSparkline
          mutedColor={mutedColor}
          strokeColor={strokeColor}
          values={item.sparkline}
          visualKind={item.visualKind ?? 'bars'}
        />
      </View>

      <View className="flex-row items-center justify-between gap-2">
        <Text className={cn('min-w-0 flex-1 text-xs tabular-nums', styles.stat)} numberOfLines={1}>
          {item.statLine}
        </Text>
        <View className={cn('flex-row items-center gap-1 rounded-full px-2.5 py-1', styles.pill)}>
          <Text className={cn('font-medium text-xs', styles.pillText)} numberOfLines={1}>
            {item.actionLabel}
          </Text>
          <Svg height={11} viewBox="0 0 12 12" width={11}>
            <Path
              d="M3.5 8.5L8.5 3.5M4 3.5H8.5V8"
              fill="none"
              stroke={arrowColor}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
            />
          </Svg>
        </View>
      </View>
    </TactilePressable>
  );
}

/**
 * Horizontal snap-scrolling editorial magazine cover shelf for AI Footprint issues
 * (`Weekly`, `Daily`, `Monthly`, `Yearly`). Peeks the adjacent cover on the right.
 */
export function EditorialCoverShelf({
  items,
  accessibilityLabel,
  testID,
}: EditorialCoverShelfProps) {
  return (
    <ScrollView
      accessibilityLabel={accessibilityLabel}
      contentContainerClassName="gap-3 pr-6"
      decelerationRate="fast"
      horizontal
      nestedScrollEnabled
      showsHorizontalScrollIndicator={false}
      snapToAlignment="start"
      snapToInterval={COVER_WIDTH + COVER_GAP}
      testID={testID}
    >
      {items.map((item) => (
        <EditorialCoverCard item={item} key={item.id} />
      ))}
    </ScrollView>
  );
}
