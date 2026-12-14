import { View } from 'react-native';

export type ProgressTrackProps = {
  percent: number;
  trackTestID?: string;
};

/** A quiet track underneath a label. The data owner decides when the operation is actually complete. */
export function ProgressTrack({ percent, trackTestID }: ProgressTrackProps) {
  const value = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ max: 100, min: 0, now: value }}
      className="mt-1 h-0.5 w-full overflow-hidden rounded-full bg-secondary"
      testID={trackTestID}
    >
      <View className="h-full rounded-full bg-primary" style={{ width: `${value}%` }} />
    </View>
  );
}
