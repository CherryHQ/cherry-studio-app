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

const INITIAL_PINCH = {
  active: false,
  lastFocalX: 0,
  lastFocalY: 0,
  startFocalX: 0,
  startFocalY: 0,
  startScale: 1,
  startX: 0,
  startY: 0,
};

function clamp(value: number, limit: number) {
  'worklet';
  return Math.min(limit, Math.max(-limit, value));
}

/**
 * UI-thread pinch-zoom, 2D pan, and double-tap zoom for fullscreen tables, charts, and media.
 * Remaps unrotated stage touch coordinates when rotated 90 degrees into landscape mode.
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
  const saved = useSharedValue({ x: 0, y: 0 });
  const pinchState = useSharedValue(INITIAL_PINCH);
  const wasZoomed = useSharedValue(false);
  const layout = useSharedValue({
    contentH: content.height,
    contentW: content.width,
    landscape: isLandscape,
    stageH: stage.height,
    stageW: stage.width,
    vpH: viewport.height,
    vpW: viewport.width,
  });

  useLayoutEffect(() => {
    layout.set({
      contentH: content.height,
      contentW: content.width,
      landscape: isLandscape,
      stageH: stage.height,
      stageW: stage.width,
      vpH: viewport.height,
      vpW: viewport.width,
    });
  }, [
    content.height,
    content.width,
    isLandscape,
    layout,
    stage.height,
    stage.width,
    viewport.height,
    viewport.width,
  ]);

  const notifyZoomChange = useCommittedCallback(onZoomChange);

  const cancelMotion = useCallback(() => {
    'worklet';
    cancelAnimation(scale);
    cancelAnimation(translateX);
    cancelAnimation(translateY);
  }, [scale, translateX, translateY]);

  const toLocalOffset = useCallback(
    (screenX: number, screenY: number) => {
      'worklet';
      const l = layout.get();
      const ox = screenX - l.stageW / 2;
      const oy = screenY - l.stageH / 2;
      return l.landscape ? { x: oy, y: -ox } : { x: ox, y: oy };
    },
    [layout],
  );

  const computeBounds = useCallback(
    (nextScale: number) => {
      'worklet';
      const l = layout.get();
      const effectiveW = l.contentW > 0 ? l.contentW : l.vpW;
      const effectiveH = l.contentH > 0 ? l.contentH : l.vpH;
      return {
        maxX: Math.max(0, (effectiveW * nextScale - l.vpW) / 2),
        maxY: Math.max(0, (effectiveH * nextScale - l.vpH) / 2),
      };
    },
    [layout],
  );

  const markZoomed = useCallback(() => {
    'worklet';
    if (!wasZoomed.get()) {
      wasZoomed.set(true);
      scheduleOnRN(notifyZoomChange, true);
    }
  }, [notifyZoomChange, wasZoomed]);

  const resetAnimated = useCallback(() => {
    'worklet';
    const shouldNotify = wasZoomed.get();
    wasZoomed.set(false);
    if (shouldNotify) scheduleOnRN(notifyZoomChange, false);
    scale.set(withTiming(1, ZOOM_TIMING));
    translateX.set(withTiming(0, ZOOM_TIMING));
    translateY.set(withTiming(0, ZOOM_TIMING));
    saved.set({ x: 0, y: 0 });
  }, [notifyZoomChange, saved, scale, translateX, translateY, wasZoomed]);

  const resetFromJs = useCallback(() => {
    cancelMotion();
    wasZoomed.set(false);
    notifyZoomChange(false);
    scale.set(withTiming(1, ZOOM_TIMING));
    translateX.set(withTiming(0, ZOOM_TIMING));
    translateY.set(withTiming(0, ZOOM_TIMING));
    saved.set({ x: 0, y: 0 });
  }, [cancelMotion, notifyZoomChange, saved, scale, translateX, translateY, wasZoomed]);

  const resetImmediate = useCallback(() => {
    cancelMotion();
    pinchState.set(INITIAL_PINCH);
    wasZoomed.set(false);
    scale.set(1);
    translateX.set(0);
    translateY.set(0);
    saved.set({ x: 0, y: 0 });
  }, [cancelMotion, pinchState, saved, scale, translateX, translateY, wasZoomed]);

  const gestures = useMemo(() => {
    const pan = Gesture.Pan()
      .maxPointers(1)
      .onStart(() => {
        if (pinchState.get().active) return;
        cancelMotion();
        saved.set({ x: translateX.get(), y: translateY.get() });
      })
      .onUpdate((event) => {
        if (pinchState.get().active) return;
        const isRotated = layout.get().landscape;
        const dx = isRotated ? event.translationY : event.translationX;
        const dy = isRotated ? -event.translationX : event.translationY;
        const origin = saved.get();
        translateX.set(origin.x + dx);
        translateY.set(origin.y + dy);
      })
      .onEnd(() => {
        if (pinchState.get().active) return;
        const { maxX, maxY } = computeBounds(scale.get());
        const currentX = translateX.get();
        const currentY = translateY.get();
        const targetX = clamp(currentX, maxX);
        const targetY = clamp(currentY, maxY);
        saved.set({ x: targetX, y: targetY });
        if (targetX !== currentX) translateX.set(withSpring(targetX, ZOOM_SPRING));
        if (targetY !== currentY) translateY.set(withSpring(targetY, ZOOM_SPRING));
      });

    const pinch = Gesture.Pinch()
      .onStart((event) => {
        cancelMotion();
        const focal = toLocalOffset(event.focalX, event.focalY);
        pinchState.set({
          active: true,
          lastFocalX: focal.x,
          lastFocalY: focal.y,
          startFocalX: focal.x,
          startFocalY: focal.y,
          startScale: scale.get(),
          startX: translateX.get(),
          startY: translateY.get(),
        });
      })
      .onUpdate((event) => {
        if (event.numberOfPointers < 2) return;
        const state = pinchState.get();
        const focal = toLocalOffset(event.focalX, event.focalY);
        const nextScale = Math.min(
          MAX_SCALE * PINCH_MAX_OVERSCALE,
          Math.max(PINCH_MIN_OVERSCALE, state.startScale * event.scale),
        );
        const ratio = nextScale / state.startScale;
        scale.set(nextScale);
        translateX.set(focal.x - (state.startFocalX - state.startX) * ratio);
        translateY.set(focal.y - (state.startFocalY - state.startY) * ratio);
        pinchState.set({ ...state, lastFocalX: focal.x, lastFocalY: focal.y });
      })
      .onFinalize(() => {
        const state = pinchState.get();
        if (!state.active) return;
        pinchState.set({ ...state, active: false });
        const currentScale = scale.get();
        if (currentScale <= 1.01) {
          resetAnimated();
          return;
        }
        const targetScale = Math.min(MAX_SCALE, currentScale);
        const ratio = targetScale / currentScale;
        const currentX = translateX.get();
        const currentY = translateY.get();
        const rawX =
          targetScale !== currentScale
            ? state.lastFocalX - (state.lastFocalX - currentX) * ratio
            : currentX;
        const rawY =
          targetScale !== currentScale
            ? state.lastFocalY - (state.lastFocalY - currentY) * ratio
            : currentY;
        const { maxX, maxY } = computeBounds(targetScale);
        const targetX = clamp(rawX, maxX);
        const targetY = clamp(rawY, maxY);
        saved.set({ x: targetX, y: targetY });
        if (targetScale !== currentScale) scale.set(withSpring(targetScale, ZOOM_SPRING));
        if (targetX !== currentX) translateX.set(withSpring(targetX, ZOOM_SPRING));
        if (targetY !== currentY) translateY.set(withSpring(targetY, ZOOM_SPRING));
        markZoomed();
      });

    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .onEnd((event, success) => {
        if (!success) return;
        if (scale.get() > 1.01) {
          resetAnimated();
          return;
        }
        const local = toLocalOffset(event.x, event.y);
        const { maxX, maxY } = computeBounds(DOUBLE_TAP_SCALE);
        const targetX = clamp(-local.x * (DOUBLE_TAP_SCALE - 1), maxX);
        const targetY = clamp(-local.y * (DOUBLE_TAP_SCALE - 1), maxY);
        scale.set(withTiming(DOUBLE_TAP_SCALE, ZOOM_TIMING));
        translateX.set(withTiming(targetX, ZOOM_TIMING));
        translateY.set(withTiming(targetY, ZOOM_TIMING));
        saved.set({ x: targetX, y: targetY });
        markZoomed();
      });

    return {
      doubleTap,
      gesture: Gesture.Race(doubleTap, Gesture.Simultaneous(pinch, pan)),
      pan,
    };
  }, [
    cancelMotion,
    computeBounds,
    layout,
    markZoomed,
    pinchState,
    resetAnimated,
    saved,
    scale,
    toLocalOffset,
    translateX,
    translateY,
  ]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.get() },
      { translateY: translateY.get() },
      { scale: scale.get() },
    ],
  }));

  return {
    animatedStyle,
    ...gestures,
    reset: resetFromJs,
    resetImmediate,
  };
}
