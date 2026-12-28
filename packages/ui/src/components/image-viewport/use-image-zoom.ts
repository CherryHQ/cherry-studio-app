import { useCallback, useLayoutEffect, useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  ReduceMotion,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { gestureMotion } from '../../motion/tokens';
import { useCommittedCallback } from '../../utils/use-committed-callback';
import type { fitImageViewport } from './image-coordinates';

const MAX_SCALE = 4;
const PINCH_MIN_OVERSCALE = 0.85;
const PINCH_MAX_OVERSCALE = 1.15;
const DOUBLE_TAP_SCALE = 2.5;
const ZOOM_SPRING = { ...gestureMotion.zoomSettle, reduceMotion: ReduceMotion.System } as const;
const ZOOM_TIMING = {
  duration: gestureMotion.duration,
  reduceMotion: ReduceMotion.System,
} as const;

type ImageViewport = ReturnType<typeof fitImageViewport>;

function panLimit(size: number, zoom: number, imageSize?: number) {
  'worklet';
  if (zoom <= 1 || imageSize === 0) return 0;
  const limit = (size * (zoom - 1)) / 2;
  // Image margins may tighten the frame limit, never extend it at low zoom.
  return imageSize === undefined ? limit : Math.min(limit, Math.abs(imageSize * zoom - size) / 2);
}

function panLimits(width: number, height: number, zoom: number, viewport?: ImageViewport) {
  'worklet';
  return {
    maxX: panLimit(width, zoom, viewport?.imageWidth),
    maxY: panLimit(viewport?.height ?? height, zoom, viewport?.imageHeight),
  };
}

function clampPan(offset: number, limit: number) {
  'worklet';
  return limit === 0 ? 0 : Math.min(limit, Math.max(-limit, offset));
}

export function useImageZoom({
  height,
  width,
  viewport,
  onZoomChange,
  resetNotification,
}: {
  height: number;
  width: number;
  viewport?: { get(): ImageViewport };
  onZoomChange: (zoomed: boolean) => void;
  resetNotification: 'immediate' | 'animation-end';
}) {
  const scale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);
  const pinchActive = useSharedValue(false);
  const panMode = useSharedValue<'idle' | 'swipe' | 'zoom' | 'rebase'>('idle');
  const panOriginX = useSharedValue(0);
  const panOriginY = useSharedValue(0);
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

  // Opening and closing the keyboard can both tighten a pan limit.
  // Move the drag origin by the same amount as each correction.
  useAnimatedReaction(
    () => viewport?.get(),
    (current, previous) => {
      if (!current || !previous) return;
      if (current.height === 0) {
        if (pinchActive.get()) {
          pinchActive.set(false);
          scale.set(pinchStartScale.get());
        }
        const mode = panMode.get();
        panMode.set(mode === 'zoom' || mode === 'rebase' ? 'rebase' : 'idle');
        translateX.set(0);
        translateY.set(0);
        savedX.set(0);
        savedY.set(0);
        return;
      }
      if (pinchActive.get()) return;
      const { maxX, maxY } = panLimits(width, height, scale.get(), current);
      const x = translateX.get();
      const y = translateY.get();
      if (Math.abs(x) > maxX) {
        const target = clampPan(x, maxX);
        translateX.set(target);
        savedX.set(savedX.get() + target - x);
      }
      if (Math.abs(y) > maxY) {
        const target = clampPan(y, maxY);
        translateY.set(target);
        savedY.set(savedY.get() + target - y);
      }
    },
  );

  const resetZoom = useCallback(() => {
    'worklet';
    const notifyOnEnd = resetNotificationShared.get() === 'animation-end';
    const shouldNotify = wasZoomed.get();
    if (!notifyOnEnd) {
      wasZoomed.set(false);
      if (shouldNotify) scheduleOnRN(notifyZoomChange, false);
    }
    scale.set(
      notifyOnEnd && shouldNotify
        ? withTiming(1, ZOOM_TIMING, (finished) => {
            if (finished) {
              wasZoomed.set(false);
              scheduleOnRN(notifyZoomChange, false);
            }
          })
        : withTiming(1, ZOOM_TIMING),
    );
    translateX.set(withTiming(0, ZOOM_TIMING));
    translateY.set(withTiming(0, ZOOM_TIMING));
    savedX.set(0);
    savedY.set(0);
  }, [
    notifyZoomChange,
    resetNotificationShared,
    savedX,
    savedY,
    scale,
    translateX,
    translateY,
    wasZoomed,
  ]);

  const beginPan = useCallback(() => {
    'worklet';
    if (pinchActive.get()) return;
    if (viewport?.get().height === 0) {
      panMode.set('idle');
      return;
    }
    if (viewport && scale.get() <= 1) {
      panMode.set('swipe');
      return;
    }
    cancelAnimation(scale);
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    panMode.set('zoom');
    savedX.set(translateX.get());
    savedY.set(translateY.get());
    panOriginX.set(0);
    panOriginY.set(0);
  }, [
    panMode,
    panOriginX,
    panOriginY,
    pinchActive,
    savedX,
    savedY,
    scale,
    translateX,
    translateY,
    viewport,
  ]);

  const settlePan = useCallback(() => {
    'worklet';
    const mode = panMode.get();
    if (pinchActive.get() || mode === 'idle') return;
    panMode.set('idle');
    if (mode === 'swipe') return viewport?.get().height ? 'swipe' : undefined;
    const s = scale.get();
    if (s <= 1.01) {
      resetZoom();
      return;
    }
    const { height: h, width: w } = dimensions.get();
    const { maxX, maxY } = panLimits(w, h, s, viewport?.get());
    const currentX = translateX.get();
    const currentY = translateY.get();
    const targetX = clampPan(currentX, maxX);
    const targetY = clampPan(currentY, maxY);
    savedX.set(targetX);
    savedY.set(targetY);
    if (targetX !== currentX) translateX.set(withSpring(targetX, ZOOM_SPRING));
    if (targetY !== currentY) translateY.set(withSpring(targetY, ZOOM_SPRING));
  }, [
    dimensions,
    panMode,
    pinchActive,
    resetZoom,
    savedX,
    savedY,
    scale,
    translateX,
    translateY,
    viewport,
  ]);

  const panBy = useCallback(
    (x: number, y: number) => {
      'worklet';
      const mode = panMode.get();
      if (mode === 'idle' || mode === 'swipe' || pinchActive.get() || viewport?.get().height === 0)
        return;
      if (mode === 'rebase') {
        cancelAnimation(scale);
        cancelAnimation(translateX);
        cancelAnimation(translateY);
        savedX.set(translateX.get());
        savedY.set(translateY.get());
        panOriginX.set(x);
        panOriginY.set(y);
        panMode.set('zoom');
        return;
      }
      translateX.set(savedX.get() + (x - panOriginX.get()));
      translateY.set(savedY.get() + (y - panOriginY.get()));
    },
    [
      panMode,
      panOriginX,
      panOriginY,
      pinchActive,
      savedX,
      savedY,
      scale,
      translateX,
      translateY,
      viewport,
    ],
  );

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onStart((event) => {
          if (viewport?.get().height === 0) return;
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
          if (!pinchActive.get() || event.numberOfPointers < 2) return;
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
          panMode.set(viewport && currentScale <= 1.01 ? 'idle' : 'rebase');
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
          const { maxX, maxY } = panLimits(w, h, targetScale, viewport?.get());
          const targetX = clampPan(rawX, maxX);
          const targetY = clampPan(rawY, maxY);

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
      panMode,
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
      translateX,
      translateY,
      viewport,
      wasZoomed,
    ],
  );

  const doubleTap = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((event) => {
          if (viewport?.get().height === 0) return;
          if (scale.get() > 1) {
            resetZoom();
            return;
          }
          const { height: h, width: w } = dimensions.get();
          const { maxX, maxY } = panLimits(w, h, DOUBLE_TAP_SCALE, viewport?.get());
          const targetX = clampPan(-(event.x - w / 2) * (DOUBLE_TAP_SCALE - 1), maxX);
          const targetY = clampPan(-(event.y - h / 2) * (DOUBLE_TAP_SCALE - 1), maxY);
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
      dimensions,
      notifyZoomChange,
      resetZoom,
      savedX,
      savedY,
      scale,
      translateX,
      translateY,
      viewport,
      wasZoomed,
    ],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.get() },
      { translateY: translateY.get() },
      { scale: scale.get() * (viewport?.get().scale ?? 1) },
    ],
  }));

  return {
    animatedStyle,
    beginPan,
    doubleTap,
    panBy,
    pinch,
    scale,
    settlePan,
    translateX,
    translateY,
  };
}
