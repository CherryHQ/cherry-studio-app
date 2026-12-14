import { useState } from 'react';
import { type SharedValue, useDerivedValue } from 'react-native-reanimated';

/** Preserve the last measured header under an overlay. Selection temporarily replaces the input. */
export function useTranscriptInsets({
  reportedHeaderHeight,
  topInsetOverride,
  speechInset,
  selectionFooterHeight,
  composerInset,
  liveDockHeight,
  dockLift,
}: {
  reportedHeaderHeight: number;
  topInsetOverride?: number;
  speechInset: number;
  selectionFooterHeight?: number;
  composerInset?: SharedValue<number>;
  liveDockHeight?: SharedValue<number>;
  dockLift?: SharedValue<number>;
}) {
  // A header hidden under a full-screen layer reports no height; keeping the last one leaves the
  // transcript where it was, so closing the layer lands back on the same content.
  const [headerHeight, setHeaderHeight] = useState(reportedHeaderHeight);
  if (reportedHeaderHeight > 0 && reportedHeaderHeight !== headerHeight) {
    setHeaderHeight(reportedHeaderHeight);
  }

  const bottomAccessoryHeight = useDerivedValue(
    () => selectionFooterHeight ?? composerInset?.get() ?? 0,
  );
  const visualBottomAccessoryHeight = useDerivedValue(() =>
    Math.max(0, (liveDockHeight?.get() ?? 0) + (dockLift?.get() ?? 0)),
  );

  return {
    bottomAccessoryHeight,
    visualBottomAccessoryHeight,
    contentTopInset: (topInsetOverride ?? headerHeight) + speechInset,
  };
}
