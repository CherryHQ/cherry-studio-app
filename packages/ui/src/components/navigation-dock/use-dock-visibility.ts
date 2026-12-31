import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { ViewInstance } from 'react-native';
import {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { duration, easing } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import type { DockRect } from './types';

const navChromeTimingConfig = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.System,
} as const;

export function withDockTiming(value: number) {
  'worklet';
  return withTiming(value, navChromeTimingConfig);
}

/** Measures the dock/rail capsule bounds in window coordinates whenever visibility or tab count updates. */
export function useMeasureNavBounds(
  containerRef: RefObject<ViewInstance | null>,
  enabled: boolean,
  tabCount: number,
  isDragging: boolean,
  registerDockRect: (rect: DockRect | null) => void,
) {
  const measureBounds = useCallback(() => {
    containerRef.current?.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) {
        registerDockRect({ height, width, x, y });
      }
    });
  }, [containerRef, registerDockRect]);

  useEffect(() => {
    if (!enabled) return;
    measureBounds();
  }, [enabled, isDragging, measureBounds, tabCount]);

  return measureBounds;
}

export function useDockVisibility(
  visible: boolean,
  axis: 'horizontal' | 'vertical' | 'vertical-left',
) {
  const reducedMotion = useLiveReducedMotion();
  const dockVisibility = useSharedValue(visible ? 1 : 0);
  const didMountVisibilityRef = useRef(false);

  useEffect(() => {
    if (!didMountVisibilityRef.current) {
      didMountVisibilityRef.current = true;
      return;
    }
    const target = visible ? 1 : 0;
    dockVisibility.set(
      reducedMotion
        ? target
        : withTiming(target, { ...navChromeTimingConfig, reduceMotion: ReduceMotion.Never }),
    );
  }, [dockVisibility, visible, reducedMotion]);

  return useAnimatedStyle(() => {
    const progress = dockVisibility.get();
    const offset = (1 - progress) * 20;
    return {
      opacity: progress,
      transform:
        axis === 'horizontal'
          ? [{ translateY: offset }]
          : [{ translateX: axis === 'vertical-left' ? -offset : offset }],
    };
  });
}
