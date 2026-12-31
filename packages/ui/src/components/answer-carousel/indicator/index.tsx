import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import { Spinner } from '@ui/components/loading/spinner';
import { ShimmerText } from '@ui/components/shimmer-text';
import { Skeleton } from '@ui/components/skeleton';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { Inline } from '@ui/layout/content-stack';
import { cn } from '@ui/utils/cn';
import { View, Pressable } from 'react-native';

export type AnswerState = 'pending' | 'error';

export function AnswerPending({ label }: { label: string }) {
  return <ShimmerText className="text-base text-muted-foreground">{label}</ShimmerText>;
}

export function AnswerStatus({
  status,
  pendingLabel,
}: {
  status?: AnswerState;
  pendingLabel: string;
}) {
  if (status === 'pending')
    return (
      <Inline gap="tight">
        <Spinner size="sm" />
        <Typography.Caption tone="subtle">{pendingLabel}</Typography.Caption>
      </Inline>
    );
  if (status === 'error') return <Glyph icon={CircleAlertIcon} size="caption" tone="destructive" />;
  return null;
}

export function AnswerSkeleton() {
  return (
    <View className="gap-2 py-1">
      <Skeleton className="h-4 w-full rounded-md" />
      <Skeleton className="h-4 w-11/12 rounded-md" />
      <Skeleton className="h-4 w-2/3 rounded-md" />
    </View>
  );
}

/** Where the shown answer sits among its question's answers; a dot shows that answer. */
export function AnswerDots({
  count,
  index,
  onSelect,
  pageLabel,
}: {
  count: number;
  index: number;
  onSelect: (index: number) => void;
  pageLabel: (index: number) => string;
}) {
  return (
    <Inline gap="snug" justify="center">
      {Array.from({ length: count }, (_, dot) => (
        <Pressable
          accessibilityLabel={pageLabel(dot)}
          accessibilityRole="button"
          accessibilityState={{ selected: dot === index }}
          hitSlop={{ bottom: 10, left: 4, right: 4, top: 10 }}
          key={dot}
          onPress={() => onSelect(dot)}
        >
          <View
            className={cn(
              'h-1.5 rounded-full',
              dot === index ? 'w-4.5 bg-foreground' : 'w-1.5 bg-border-strong',
            )}
          />
        </Pressable>
      ))}
    </Inline>
  );
}
