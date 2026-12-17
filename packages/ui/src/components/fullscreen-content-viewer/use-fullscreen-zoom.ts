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

import { gestureMotion } from '../../motion/tokens';
import { useCommittedCallback } from '../../utils/use-committed-callback';

const MAX_SCALE = 4;
const PINCH_MIN_OVERSCALE = 0.85;
const PINCH_MAX_OVERSCALE = 1.15;
const DOUBLE_TAP_SCALE = 2.25;
const ZOOM_SPRING = { ...gestureMotion.zoomSettle, reduceMotion: ReduceMotion.System } as const;
const ZOOM_TIMING = {
  duration: gestureMotion.duration,
  reduceMotion: ReduceMotion.System,
} as const;

type Dimensions = { height: number; width: number };

/**
 * UI-thread pinch-zoom, 2D pan, and double-tap zoom for fullscreen tables, charts, and media.
 * Remaps screen drag vectors when the stage is rotated 90 degrees into landscape mode.
 */
export function useFullscreenZoom({
  content,
  isLandscape,
  onZoomChange,
  stage,
  viewport,
}: {
  content: Dimensions;
  isLandscape: boolean;
  onZoomChange: (zoomed: boolean) => void;
  /** Unrotated outer stage size that receives touch coordinates from GestureDetector. */
  stage: Dimensions;
  /** Logical viewport size (swapped when rotated 90 degrees into landscape). */
  viewport: Dimensions;
}) {
  const scale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);
  const pinchActive = useSharedValue(false);
  const pinchStartScale = useSharedValue(1);
  const pinchStartX = useSharedValue(0);
  const pinchStartY = useSharedValue(0);
  const pinchStartFocalX = useSharedValue(0);
  const pinchStartFocalY = useSharedValue(0);
  const pinchLastFocalX = useSharedValue(0);
  const pinchLastFocalY = useSharedValue(0);
  const wasZoomed = useSharedValue(false);

  const stageSize = useSharedValue(stage);
  const viewportSize = useSharedValue(viewport);
  const contentSize = useSharedValue(content);
  const landscape = useSharedValue(isLandscape);

  useLayoutEffect(() => {
    stageSize.set(stage);
    viewportSize.set(viewport);
    contentSize.set(content);
    landscape.set(isLandscape);
  }, [content, contentSize, isLandscape, landscape, stage, stageSize, viewport, viewportSize]);

  const notifyZoomChange = useCommittedCallback(onZoomChange);

  const toLocalOffset = useCallback(
    (screenX: number, screenY: number) => {
      'worklet';
      const st = stageSize.get();
      const ox = screenX - st.width / 2;
      const oy = screenY - st.height / 2;
      return landscape.get() ? { x: oy, y: -ox } : { x: ox, y: oy };
    },
    [landscape, stageSize],
  );

  const computeBounds = useCallback(
    (nextScale: number) => {
      'worklet';
      const vp = viewportSize.get();
      const ct = contentSize.get();
      const effectiveW = ct.width > 0 ? ct.width : vp.width;
      const effectiveH = ct.height > 0 ? ct.height : vp.height;
      return {
        maxX: Math.max(0, (effectiveW * nextScale - vp.width) / 2),
        maxY: Math.max(0, (effectiveH * nextScale - vp.height) / 2),
      };
    },
    [contentSize, viewportSize],
  );

  const resetZoom = useCallback(() => {
    'worklet';
    const shouldNotify = wasZoomed.get();
    wasZoomed.set(false);
    if (shouldNotify) scheduleOnRN(notifyZoomChange, false);
    scale.set(withTiming(1, ZOOM_TIMING));
    translateX.set(withTiming(0, ZOOM_TIMING));
    translateY.set(withTiming(0, ZOOM_TIMING));
    savedX.set(0);
    savedY.set(0);
  }, [notifyZoomChange, savedX, savedY, scale, translateX, translateY, wasZoomed]);

  const resetFromJs = useCallback(() => {
    cancelAnimation(scale);
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    wasZoomed.set(false);
    notifyZoomChange(false);
    scale.set(withTiming(1, ZOOM_TIMING));
    translateX.set(withTiming(0, ZOOM_TIMING));
    translateY.set(withTiming(0, ZOOM_TIMING));
    savedX.set(0);
    savedY.set(0);
  }, [notifyZoomChange, savedX, savedY, scale, translateX, translateY, wasZoomed]);

  const resetImmediate = useCallback(() => {
    cancelAnimation(scale);
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    pinchActive.set(false);
    wasZoomed.set(false);
    scale.set(1);
    translateX.set(0);
    translateY.set(0);
    savedX.set(0);
    savedY.set(0);
  }, [pinchActive, savedX, savedY, scale, translateX, translateY, wasZoomed]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .maxPointers(1)
        .onStart(() => {
          if (pinchActive.get()) return;
          cancelAnimation(scale);
          cancelAnimation(translateX);
          cancelAnimation(translateY);
          savedX.set(translateX.get());
          savedY.set(translateY.get());
        })
        .onUpdate((event) => {
          if (pinchActive.get()) return;
          // In rotated 90deg clockwise landscape mode, screen +Y maps to local +X and screen +X maps to local -Y.
          const dx = landscape.get() ? event.translationY : event.translationX;
          const dy = landscape.get() ? -event.translationX : event.translationY;
          translateX.set(savedX.get() + dx);
          translateY.set(savedY.get() + dy);
        })
        .onEnd(() => {
          if (pinchActive.get()) return;
          const s = scale.get();
          const { maxX, maxY } = computeBounds(s);
          const currentX = translateX.get();
          const currentY = translateY.get();
          const targetX = Math.min(maxX, Math.max(-maxX, currentX));
          const targetY = Math.min(maxY, Math.max(-maxY, currentY));
          savedX.set(targetX);
          savedY.set(targetY);
          if (targetX !== currentX) translateX.set(withSpring(targetX, ZOOM_SPRING));
          if (targetY !== currentY) translateY.set(withSpring(targetY, ZOOM_SPRING));
        }),
    [computeBounds, landscape, pinchActive, savedX, savedY, scale, translateX, translateY],
  );

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onStart((event) => {
          cancelAnimation(scale);
          cancelAnimation(translateX);
          cancelAnimation(translateY);
          const focal = toLocalOffset(event.focalX, event.focalY);
          pinchActive.set(true);
          pinchStartScale.set(scale.get());
          pinchStartX.set(translateX.get());
          pinchStartY.set(translateY.get());
          pinchStartFocalX.set(focal.x);
          pinchStartFocalY.set(focal.y);
          pinchLastFocalX.set(focal.x);
          pinchLastFocalY.set(focal.y);
        })
        .onUpdate((event) => {
          if (event.numberOfPointers < 2) return;
          const focal = toLocalOffset(event.focalX, event.focalY);
          const startScale = pinchStartScale.get();
          const nextScale = Math.min(
            MAX_SCALE * PINCH_MAX_OVERSCALE,
            Math.max(PINCH_MIN_OVERSCALE, startScale * event.scale),
          );
          const ratio = nextScale / startScale;
          scale.set(nextScale);
          translateX.set(focal.x - (pinchStartFocalX.get() - pinchStartX.get()) * ratio);
          translateY.set(focal.y - (pinchStartFocalY.get() - pinchStartY.get()) * ratio);
          pinchLastFocalX.set(focal.x);
          pinchLastFocalY.set(focal.y);
        })
        .onFinalize(() => {
          if (!pinchActive.get()) return;
          pinchActive.set(false);
          const currentScale = scale.get();
          if (currentScale <= 1.01) {
            resetZoom();
            return;
          }
          const targetScale = Math.min(MAX_SCALE, currentScale);
          const focalX = pinchLastFocalX.get();
          const focalY = pinchLastFocalY.get();
          const ratio = targetScale / currentScale;
          const rawX =
            targetScale !== currentScale
              ? focalX - (focalX - translateX.get()) * ratio
              : translateX.get();
          const rawY =
            targetScale !== currentScale
              ? focalY - (focalY - translateY.get()) * ratio
              : translateY.get();
          const { maxX, maxY } = computeBounds(targetScale);
          const targetX = Math.min(maxX, Math.max(-maxX, rawX));
          const targetY = Math.min(maxY, Math.max(-maxY, rawY));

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
      computeBounds,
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
      savedX,
      savedY,
      scale,
      toLocalOffset,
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
          if (scale.get() > 1.01) {
            resetZoom();
            return;
          }
          const local = toLocalOffset(event.x, event.y);
          const { maxX, maxY } = computeBounds(DOUBLE_TAP_SCALE);
          const targetX = Math.min(maxX, Math.max(-maxX, -local.x * (DOUBLE_TAP_SCALE - 1)));
          const targetY = Math.min(maxY, Math.max(-maxY, -local.y * (DOUBLE_TAP_SCALE - 1)));
          scale.set(withTiming(DOUBLE_TAP_SCALE, ZOOM_TIMING));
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
      computeBounds,
      notifyZoomChange,
      resetZoom,
      savedX,
      savedY,
      scale,
      toLocalOffset,
      translateX,
      translateY,
      wasZoomed,
    ],
  );

  const gesture = useMemo(
    () => Gesture.Race(doubleTap, Gesture.Simultaneous(pinch, pan)),
    [doubleTap, pan, pinch],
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
    gesture,
    reset: resetFromJs,
    resetImmediate,
  };
}
