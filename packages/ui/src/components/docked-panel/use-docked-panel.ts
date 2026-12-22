import { useCallback, useState } from 'react';
import { Keyboard } from 'react-native';
import {
  cancelAnimation,
  ReduceMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { haptics } from '../../haptics';
import { duration, easing } from '../../motion/tokens';
import { useEdgePanel } from '../../motion/use-edge-panel';
const TUCK_DELAY = 2200;
const MORPH = { duration: duration.fast, easing: easing.inOut };

export function useDockedPanel() {
  const [popoverHeight, setPopoverHeight] = useState(0);
  const wakeProgress = useSharedValue(0);
  const wake = useCallback(() => {
    'worklet';
    cancelAnimation(wakeProgress);
    wakeProgress.set(withTiming(1, MORPH));
  }, [wakeProgress]);
  const tuck = useCallback(() => {
    'worklet';
    cancelAnimation(wakeProgress);
    // Keep the dwell under Reduce Motion, then switch to the resting bar immediately.
    wakeProgress.set(withDelay(TUCK_DELAY, withTiming(0, MORPH), ReduceMotion.Never));
  }, [wakeProgress]);

  const {
    open,
    close,
    isOpen,
    hasExited,
    motion: panelProgress,
    reducedMotion,
  } = useEdgePanel({
    entrance: 'settle',
    onOpen() {
      wake();
      Keyboard.dismiss();
      haptics.light();
    },
    onClose: tuck,
    onExited: () => setPopoverHeight(0),
  });
  return {
    open,
    close,
    isOpen,
    isVisible: isOpen || !hasExited,
    wake,
    tuck,
    wakeProgress,
    panelProgress,
    reducedMotion,
    popoverHeight,
    setPopoverHeight,
  };
}
