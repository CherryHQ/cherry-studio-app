import { useState } from 'react';
import { type SharedValue, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toolbarMetrics } from './toolbar-metrics';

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

  // A newly opened transcript starts at the most recent turn.
  const scrollProgress = useSharedValue(1);
  const { top: statusBarInset } = useSafeAreaInsets();
  // The avatar and name pill hang below the navigation bar. Inline headers already own their space.
  const topInset =
    topInsetOverride ?? Math.max(headerHeight, statusBarInset + toolbarMetrics.hangingRowHeight);
  const bottomAccessoryHeight = useDerivedValue(
    () => selectionFooterHeight ?? composerInset?.get() ?? 0,
  );
  const visualBottomAccessoryHeight = useDerivedValue(() =>
    Math.max(0, (liveDockHeight?.get() ?? 0) + (dockLift?.get() ?? 0)),
  );

  return {
    scrollProgress,
    statusBarInset,
    bottomAccessoryHeight,
    visualBottomAccessoryHeight,
    contentTopInset: topInset + speechInset,
  };
}
