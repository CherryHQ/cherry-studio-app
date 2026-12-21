import type { ReactElement } from 'react';
import { Platform } from 'react-native';
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler';

const DISABLED_BARRIER_CONFIG: NonNullable<Parameters<typeof useTapGesture>[0]> = {
  disableReanimated: true,
  enabled: false,
};

/**
 * Stops Android Gesture Handler hit-testing from passing through a transparent or custom-drawn
 * container to sibling controls underneath.
 *
 * RNGH's Android `shouldHandlerlessViewBecomeTouchTarget` skips handlerless `ViewGroup`s with
 * `background == null` unless their parent is `RNGestureHandlerDetectorView`. Wrapping the single
 * container view in a v3 `NativeDetector` with a disabled gesture satisfies that check without
 * registering a competing recognizer, clipping shadows, or blocking ancestor gestures.
 */
export function GestureTouchBarrier({ children }: { children: ReactElement }) {
  if (Platform.OS !== 'android') {
    return children;
  }

  return <AndroidGestureTouchBarrier>{children}</AndroidGestureTouchBarrier>;
}

function AndroidGestureTouchBarrier({ children }: { children: ReactElement }) {
  const gesture = useTapGesture(DISABLED_BARRIER_CONFIG);
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}
