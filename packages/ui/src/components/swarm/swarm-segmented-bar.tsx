import { View } from 'react-native';

import { cn } from '../../utils';

const MAX_SEGMENTS = 12;

export type SwarmSegmentedBarProps = {
  readonly done: number;
  readonly total: number;
  readonly blocked?: number;
  readonly compact?: boolean;
};

/**
 * Monochrome segmented rounded-pill progress bar shared across the Honeycomb Stage
 * progress card, Board floating dock, and Audit task board.
 */
export function SwarmSegmentedBar({
  blocked = 0,
  compact = false,
  done,
  total,
}: SwarmSegmentedBarProps) {
  const safeTotal = Math.max(1, total);
  const count = Math.min(safeTotal, MAX_SEGMENTS);
  const ratio = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
  const filledCount = Math.round(ratio * count);
  const warningIndex = blocked > 0 && filledCount < count ? filledCount : -1;

  const segments = Array.from({ length: count }, (_, position) => ({
    key: `seg-${position}`,
    tone:
      position < filledCount
        ? ('done' as const)
        : position === warningIndex
          ? ('blocked' as const)
          : ('idle' as const),
  }));

  return (
    <View className={cn('flex-row items-center', compact ? 'gap-0.5' : 'gap-1')}>
      {segments.map((segment) => (
        <View
          className={cn(
            'flex-1 rounded-full',
            compact ? 'h-1' : 'h-1.5',
            segment.tone === 'done'
              ? 'bg-foreground'
              : segment.tone === 'blocked'
                ? 'bg-warning'
                : 'bg-secondary',
          )}
          key={segment.key}
        />
      ))}
    </View>
  );
}
