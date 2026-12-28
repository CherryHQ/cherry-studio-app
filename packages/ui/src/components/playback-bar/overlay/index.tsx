import { type PropsWithChildren, useCallback, useEffect } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import Animated, { type EntryExitAnimationFunction, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSetPlaybackInset } from '../../../layout/playback-inset';
import { toolbarMetrics } from '../../../layout/toolbar-metrics';
import { duration, easing } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';

const CAPSULE_TOP_GAP = 6;
const capsuleTiming = { duration: duration.fast, easing: easing.sheet };

// Motion: floating reading capsule appears cleanly below the top bar from subtle scale and lift.
const capsuleEnter: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ translateY: -8 }, { scale: 0.96 }] },
    animations: {
      opacity: withTiming(1, capsuleTiming),
      transform: [
        { translateY: withTiming(0, capsuleTiming) },
        { scale: withTiming(1, capsuleTiming) },
      ],
    },
  };
};

const capsuleExit: EntryExitAnimationFunction = () => {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
    animations: {
      opacity: withTiming(0, capsuleTiming),
      transform: [
        { translateY: withTiming(-8, capsuleTiming) },
        { scale: withTiming(0.96, capsuleTiming) },
      ],
    },
  };
};

export function PlaybackOverlay({ children, testID }: PropsWithChildren<{ testID?: string }>) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useLiveReducedMotion();
  const setInset = useSetPlaybackInset();
  useEffect(() => () => setInset?.(0), [setInset]);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const height = Math.ceil(event.nativeEvent.layout.height);
      setInset?.(height > 0 ? height + CAPSULE_TOP_GAP : 0);
    },
    [setInset],
  );

  const motion = reducedMotion ? {} : { entering: capsuleEnter, exiting: capsuleExit };

  return (
    <Animated.View
      className="absolute right-4 left-4 z-30"
      onLayout={handleLayout}
      pointerEvents="box-none"
      style={{ top: insets.top + toolbarMetrics.rowHeight + CAPSULE_TOP_GAP }}
      testID={testID}
      {...motion}
    >
      {children}
    </Animated.View>
  );
}
