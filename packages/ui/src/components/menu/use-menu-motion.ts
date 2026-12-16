import { useEffect, useState } from 'react';
import {
  cancelAnimation,
  useSharedValue,
  withTiming,
  type WithTimingConfig,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useLiveReducedMotion } from '../../motion-preferences';
import { menuCloseMotion, menuOpenMotion } from './menu-motion';

/** Closing disables rows immediately and retains the surface through its exit. */
export function useMenuMotion(
  isOpen: boolean,
  isMeasured = true,
  motion?: { closeMotion?: WithTimingConfig; openMotion?: WithTimingConfig },
) {
  const progress = useSharedValue(0);
  const isReducedMotion = useLiveReducedMotion();
  const [hasExited, setHasExited] = useState(!isOpen);
  const openMotion = motion?.openMotion ?? menuOpenMotion;
  const closeMotion = motion?.closeMotion ?? menuCloseMotion;

  // A new open starts a new presentation before children commit. Only the
  // animation completion below marks it exited; no effect copies open state.
  if (isOpen && hasExited) setHasExited(false);

  useEffect(() => {
    let isCurrent = true;
    const finishExit = () => {
      if (isCurrent) setHasExited(true);
    };
    if (isOpen) {
      if (isMeasured) {
        progress.set(isReducedMotion ? 1 : withTiming(1, openMotion));
      }
    } else {
      progress.set(
        withTiming(0, isReducedMotion ? { duration: 0 } : closeMotion, (finished) => {
          if (finished) {
            scheduleOnRN(finishExit);
          }
        }),
      );
    }
    return () => {
      isCurrent = false;
      cancelAnimation(progress);
    };
  }, [closeMotion, isMeasured, isOpen, isReducedMotion, openMotion, progress]);

  return { progress, isVisible: isOpen || (!isReducedMotion && !hasExited) };
}
