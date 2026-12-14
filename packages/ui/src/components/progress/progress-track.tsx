import { View } from 'react-native';

export type ProgressTrackProps = {
  percent: number;
  accessibilityLabel?: string;
  variant?: 'inline' | 'download' | 'usage' | 'comparison';
  trackTestID?: string;
};

/** A quiet track underneath a label. The data owner decides when the operation is actually complete. */
export function ProgressTrack({
  percent,
  trackTestID,
  variant = 'inline',
  accessibilityLabel,
}: ProgressTrackProps) {
  const value = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const decorative = variant === 'usage' || variant === 'comparison';
  const dimensions = decorative
    ? 'h-1.5 w-full overflow-hidden rounded-full bg-secondary'
    : variant === 'download'
      ? 'h-1 overflow-hidden rounded-full bg-secondary'
      : 'mt-1 h-0.5 w-full overflow-hidden rounded-full bg-secondary';
  const fill =
    variant === 'usage'
      ? 'h-full rounded-full bg-foreground'
      : variant === 'comparison'
        ? 'h-full rounded-full bg-brand'
        : 'h-full rounded-full bg-primary';
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={decorative ? undefined : 'progressbar'}
      accessibilityValue={decorative ? undefined : { max: 100, min: 0, now: value }}
      className={dimensions}
      testID={trackTestID}
    >
      <View className={fill} style={{ width: `${value}%` }} />
    </View>
  );
}
