import { useCallback, useLayoutEffect, useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useCommittedCallback } from './useCommittedCallback';

const MAX_SCALE = 4;
const PINCH_MIN_OVERSCALE = 0.85;
const PINCH_MAX_OVERSCALE = 1.15;
const DOUBLE_TAP_SCALE = 2.5;
const ZOOM_SPRING = { dampingRatio: 1, duration: 300, reduceMotion: ReduceMotion.System } as const;
const ZOOM_TIMING = { duration: 240, reduceMotion: ReduceMotion.System } as const;

export function useImageZoom({
  height,
  width,
  onZoomChange,
  resetNotification,
}: {
  height: number;
  width: number;
  onZoomChange: (zoomed: boolean) => void;
  resetNotification: 'immediate' | 'animation-end';
}) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);
  const pinchActive = useSharedValue(false);
  const wasZoomed = useSharedValue(false);
  const pinchStartScale = useSharedValue(1);
  const pinchStartX = useSharedValue(0);
  const pinchStartY = useSharedValue(0);
  const pinchStartFocalX = useSharedValue(0);
  const pinchStartFocalY = useSharedValue(0);
  const pinchLastFocalX = useSharedValue(0);
  const pinchLastFocalY = useSharedValue(0);

  const dimensions = useSharedValue({ height, width });
  const resetNotificationShared = useSharedValue(resetNotification);
  useLayoutEffect(() => {
    dimensions.set({ height, width });
    resetNotificationShared.set(resetNotification);
  }, [dimensions, height, resetNotification, resetNotificationShared, width]);

  const notifyZoomChange = useCommittedCallback(onZoomChange);

  const resetZoom = useCallback(() => {
    'worklet';
    const notifyOnEnd = resetNotificationShared.get() === 'animation-end';
    const shouldNotify = wasZoomed.get();
    wasZoomed.set(false);
    scale.set(
      notifyOnEnd && shouldNotify
        ? withTiming(1, ZOOM_TIMING, (finished) => {
            if (finished) scheduleOnRN(notifyZoomChange, false);
          })
        : withTiming(1, ZOOM_TIMING),
    );
    savedScale.set(1);
    translateX.set(withTiming(0, ZOOM_TIMING));
    translateY.set(withTiming(0, ZOOM_TIMING));
    savedX.set(0);
    savedY.set(0);
    if (!notifyOnEnd && shouldNotify) scheduleOnRN(notifyZoomChange, false);
  }, [
    notifyZoomChange,
    resetNotificationShared,
    savedScale,
    savedX,
    savedY,
    scale,
    translateX,
    translateY,
    wasZoomed,
  ]);

  const beginPan = useCallback(() => {
    'worklet';
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    savedX.set(translateX.get());
    savedY.set(translateY.get());
  }, [savedX, savedY, translateX, translateY]);

  const settlePan = useCallback(() => {
    'worklet';
    const { height: h, width: w } = dimensions.get();
    const s = scale.get();
    const maxX = Math.max(0, (w * (s - 1)) / 2);
    const maxY = Math.max(0, (h * (s - 1)) / 2);
    const currentX = translateX.get();
    const currentY = translateY.get();
    const targetX = Math.min(maxX, Math.max(-maxX, currentX));
    const targetY = Math.min(maxY, Math.max(-maxY, currentY));
    savedX.set(targetX);
    savedY.set(targetY);
    if (targetX !== currentX) translateX.set(withSpring(targetX, ZOOM_SPRING));
    if (targetY !== currentY) translateY.set(withSpring(targetY, ZOOM_SPRING));
  }, [dimensions, savedX, savedY, scale, translateX, translateY]);

  const panBy = useCallback(
    (x: number, y: number) => {
      'worklet';
      if (pinchActive.get()) return;
      translateX.set(savedX.get() + x);
      translateY.set(savedY.get() + y);
    },
    [pinchActive, savedX, savedY, translateX, translateY],
  );

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onStart((event) => {
          cancelAnimation(scale);
          cancelAnimation(translateX);
          cancelAnimation(translateY);
          pinchActive.set(true);
          pinchStartScale.set(scale.get());
          pinchStartX.set(translateX.get());
          pinchStartY.set(translateY.get());
          pinchStartFocalX.set(event.focalX);
          pinchStartFocalY.set(event.focalY);
          pinchLastFocalX.set(event.focalX);
          pinchLastFocalY.set(event.focalY);
        })
        .onUpdate((event) => {
          if (event.numberOfPointers < 2) return;
          const { height: h, width: w } = dimensions.get();
          const cx = w / 2;
          const cy = h / 2;
          const startScale = pinchStartScale.get();
          const nextScale = Math.min(
            MAX_SCALE * PINCH_MAX_OVERSCALE,
            Math.max(PINCH_MIN_OVERSCALE, startScale * event.scale),
          );
          const ratio = nextScale / startScale;
          scale.set(nextScale);
          translateX.set(
            event.focalX - cx - (pinchStartFocalX.get() - cx - pinchStartX.get()) * ratio,
          );
          translateY.set(
            event.focalY - cy - (pinchStartFocalY.get() - cy - pinchStartY.get()) * ratio,
          );
          pinchLastFocalX.set(event.focalX);
          pinchLastFocalY.set(event.focalY);
        })
        .onFinalize(() => {
          if (!pinchActive.get()) return;
          pinchActive.set(false);
          const currentScale = scale.get();
          if (currentScale <= 1.01) {
            resetZoom();
            return;
          }
          const { height: h, width: w } = dimensions.get();
          const cx = w / 2;
          const cy = h / 2;
          const targetScale = Math.min(MAX_SCALE, currentScale);
          const focalX = pinchLastFocalX.get();
          const focalY = pinchLastFocalY.get();
          const ratio = targetScale / currentScale;
          const rawX =
            targetScale !== currentScale
              ? focalX - cx - (focalX - cx - translateX.get()) * ratio
              : translateX.get();
          const rawY =
            targetScale !== currentScale
              ? focalY - cy - (focalY - cy - translateY.get()) * ratio
              : translateY.get();
          const maxX = Math.max(0, (w * (targetScale - 1)) / 2);
          const maxY = Math.max(0, (h * (targetScale - 1)) / 2);
          const targetX = Math.min(maxX, Math.max(-maxX, rawX));
          const targetY = Math.min(maxY, Math.max(-maxY, rawY));

          savedScale.set(targetScale);
          savedX.set(targetX);
          savedY.set(targetY);
          if (targetScale !== currentScale) {
            scale.set(withSpring(targetScale, ZOOM_SPRING));
          }
          if (targetX !== translateX.get()) {
            translateX.set(withSpring(targetX, ZOOM_SPRING));
          }
          if (targetY !== translateY.get()) {
            translateY.set(withSpring(targetY, ZOOM_SPRING));
          }
          if (!wasZoomed.get()) {
            wasZoomed.set(true);
            scheduleOnRN(notifyZoomChange, true);
          }
        }),
    [
      dimensions,
      notifyZoomChange,
      pinchActive,
      pinchLastFocalX,
      pinchLastFocalY,
      pinchStartFocalX,
      pinchStartFocalY,
      pinchStartScale,
      pinchStartX,
      pinchStartY,
      resetZoom,
      savedScale,
      savedX,
      savedY,
      scale,
      translateX,
      translateY,
      wasZoomed,
    ],
  );

  const doubleTap = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((event) => {
          if (scale.get() > 1) {
            resetZoom();
            return;
          }
          const { height: h, width: w } = dimensions.get();
          const maxX = Math.max(0, (w * (DOUBLE_TAP_SCALE - 1)) / 2);
          const maxY = Math.max(0, (h * (DOUBLE_TAP_SCALE - 1)) / 2);
          const targetX = Math.min(
            maxX,
            Math.max(-maxX, -(event.x - w / 2) * (DOUBLE_TAP_SCALE - 1)),
          );
          const targetY = Math.min(
            maxY,
            Math.max(-maxY, -(event.y - h / 2) * (DOUBLE_TAP_SCALE - 1)),
          );
          scale.set(withTiming(DOUBLE_TAP_SCALE, ZOOM_TIMING));
          savedScale.set(DOUBLE_TAP_SCALE);
          translateX.set(withTiming(targetX, ZOOM_TIMING));
          translateY.set(withTiming(targetY, ZOOM_TIMING));
          savedX.set(targetX);
          savedY.set(targetY);
          if (!wasZoomed.get()) {
            wasZoomed.set(true);
            scheduleOnRN(notifyZoomChange, true);
          }
        }),
    [
      dimensions,
      notifyZoomChange,
      resetZoom,
      savedScale,
      savedX,
      savedY,
      scale,
      translateX,
      translateY,
      wasZoomed,
    ],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.get() },
      { translateY: translateY.get() },
      { scale: scale.get() },
    ],
  }));

  return {
    animatedStyle,
    beginPan,
    doubleTap,
    panBy,
    pinch,
    pinchActive,
    scale,
    settlePan,
    translateX,
    translateY,
  };
}
