import { useEffect } from 'react';
import { cancelAnimation, ReduceMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { duration, easing } from './tokens';

/** Drives matching controls through one cancellable selection transition. */
export function useSelectionProgress(isSelecting: boolean) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.set(
      withTiming(isSelecting ? 1 : 0, {
        duration: duration.fast,
        easing: easing.settle,
        reduceMotion: ReduceMotion.System,
      }),
    );
    return () => cancelAnimation(progress);
  }, [isSelecting, progress]);

  return progress;
}
