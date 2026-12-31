import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { gestureMotion } from '../../motion/tokens';
import { useCommittedCallback } from '../../utils/use-committed-callback';

const OVERSCROLL_MARGIN = 48;
const PINCH_MIN_OVERSCALE = 0.8;
const PINCH_MAX_OVERSCALE = 1.15;
const GESTURE_PRESS_COOLDOWN_MS = 160;
const CAMERA_TIMING = {
  duration: gestureMotion.duration,
  reduceMotion: ReduceMotion.System,
} as const;
const SETTLE_SPRING = {
  ...gestureMotion.cameraSettle,
  reduceMotion: ReduceMotion.System,
} as const;

/** Optional direct manipulation hooks. All coordinates below are in unscaled board space. */
export type CanvasEditing = {
  start: (x: number, y: number, scale: number) => boolean;
  update: (x: number, y: number) => void;
  finish: (commit: boolean) => void;
  tap: (x: number, y: number, scale: number, double: boolean) => void;
  zoom: (scale: number) => void;
};

export type UseCanvasCameraOptions = {
  editing?: CanvasEditing;
  canvasHeight: number;
  canvasWidth: number;
  centerX: number;
  centerY: number;
  focusPoint?: { x: number; y: number };
  initialScale: number;
  initialX: number;
  initialY: number;
  itemCount: number;
  maxScale?: number;
  minScale?: number;
  viewportHeight: number;
  viewportWidth: number;
};

function clampPan(value: number, min: number, max: number) {
  'worklet';
  return Math.min(max, Math.max(min, value));
}

function rubberBand(value: number, min: number, max: number, limit: number) {
  'worklet';
  if (value < min) {
    const delta = min - value;
    return min - limit * (1 - 1 / (1 + delta / Math.max(1, limit)));
  }
  if (value > max) {
    const delta = value - max;
    return max + limit * (1 - 1 / (1 + delta / Math.max(1, limit)));
  }
  return value;
}

function rubberBandScale(value: number, min: number, max: number) {
  'worklet';
  if (value < min) {
    const limit = Math.max(0.01, min * (1 - PINCH_MIN_OVERSCALE));
    return Math.max(
      Math.min(0.05, min * PINCH_MIN_OVERSCALE),
      min - limit * (1 - 1 / (1 + (min - value) / limit)),
    );
  }
  if (value > max) {
    const limit = Math.max(0.05, max * (PINCH_MAX_OVERSCALE - 1));
    return max + limit * (1 - 1 / (1 + (value - max) / limit));
  }
  return value;
}

/**
 * Top-left anchored 2D canvas camera with focal-point pinch zoom, bounded
 * inertia pan, overscroll snap-back, double-tap reset, and auto-pan to newly
 * added items.
 */
export function useCanvasCamera({
  canvasHeight,
  canvasWidth,
  centerX,
  centerY,
  focusPoint,
  editing,
  initialScale,
  initialX,
  initialY,
  itemCount,
  maxScale = 2,
  minScale = 0.35,
  viewportHeight,
  viewportWidth,
}: UseCanvasCameraOptions) {
  const scale = useSharedValue(initialScale);
  const translateX = useSharedValue(initialX);
  const translateY = useSharedValue(initialY);
  const pinchStartScale = useSharedValue(initialScale);
  const pinchStartX = useSharedValue(initialX);
  const pinchStartY = useSharedValue(initialY);
  const pinchStartFocalX = useSharedValue(0);
  const pinchStartFocalY = useSharedValue(0);
  const pinchLastFocalX = useSharedValue(0);
  const pinchLastFocalY = useSharedValue(0);
  const manipulating = useSharedValue(false);
  const panActive = useSharedValue(false);
  const pinchActive = useSharedValue(false);
  const hadPinch = useSharedValue(false);
  const panNeedsRebase = useSharedValue(false);
  const panBaseX = useSharedValue(initialX);
  const panBaseY = useSharedValue(initialY);
  const panOriginX = useSharedValue(0);
  const panOriginY = useSharedValue(0);

  const bounds = useSharedValue({
    canvasHeight,
    canvasWidth,
    centerX,
    centerY,
    initialScale,
    initialX,
    initialY,
    maxScale,
    minScale,
  });
  useLayoutEffect(() => {
    bounds.set({
      canvasHeight,
      canvasWidth,
      centerX,
      centerY,
      initialScale,
      initialX,
      initialY,
      maxScale,
      minScale,
    });
  }, [
    bounds,
    canvasHeight,
    canvasWidth,
    centerX,
    centerY,
    initialScale,
    initialX,
    initialY,
    maxScale,
    minScale,
  ]);

  const activeGestureCountRef = useRef(0);
  const lastGestureAtRef = useRef(0);
  const markGestureStart = useCommittedCallback(() => {
    activeGestureCountRef.current += 1;
    lastGestureAtRef.current = Date.now();
  });
  const markGestureEnd = useCommittedCallback(() => {
    activeGestureCountRef.current = Math.max(0, activeGestureCountRef.current - 1);
    lastGestureAtRef.current = Date.now();
  });
  const shouldIgnorePress = useCallback(
    () =>
      activeGestureCountRef.current > 0 ||
      Date.now() - lastGestureAtRef.current < GESTURE_PRESS_COOLDOWN_MS,
    [],
  );

  const focusX = focusPoint?.x;
  const focusY = focusPoint?.y;
  const previousItemCount = useRef(itemCount);
  const previousViewport = useRef({ viewportHeight, viewportWidth });
  useEffect(() => {
    if (editing) return;
    const itemAdded = itemCount > previousItemCount.current;
    previousItemCount.current = itemCount;
    const viewportChanged =
      previousViewport.current.viewportWidth !== viewportWidth ||
      previousViewport.current.viewportHeight !== viewportHeight;
    previousViewport.current = { viewportHeight, viewportWidth };

    const s = scale.get();
    const minX = centerX - canvasWidth * s;
    const maxX = centerX;
    const minY = centerY - canvasHeight * s;
    const maxY = centerY;

    if (itemAdded && focusX !== undefined && focusY !== undefined) {
      const targetX = Math.min(maxX, Math.max(minX, centerX - focusX * s));
      const targetY = Math.min(maxY, Math.max(minY, centerY - focusY * s));
      translateX.set(withTiming(targetX, CAMERA_TIMING));
      translateY.set(withTiming(targetY, CAMERA_TIMING));
      return;
    }

    if (viewportChanged) {
      const clampedX = Math.min(maxX, Math.max(minX, translateX.get()));
      const clampedY = Math.min(maxY, Math.max(minY, translateY.get()));
      if (clampedX !== translateX.get()) {
        translateX.set(withTiming(clampedX, CAMERA_TIMING));
      }
      if (clampedY !== translateY.get()) {
        translateY.set(withTiming(clampedY, CAMERA_TIMING));
      }
    }
  }, [
    canvasHeight,
    canvasWidth,
    centerX,
    centerY,
    editing,
    focusX,
    focusY,
    itemCount,
    scale,
    translateX,
    translateY,
    viewportHeight,
    viewportWidth,
  ]);

  const gesture = useMemo(() => {
    const pan = Gesture.Pan().maxPointers(1);
    if (!editing) pan.minDistance(4);
    pan
      .onStart((event) => {
        if (pinchActive.get()) return;
        panActive.set(true);
        scheduleOnRN(markGestureStart);
        cancelAnimation(translateX);
        cancelAnimation(translateY);
        hadPinch.set(false);
        panNeedsRebase.set(false);
        panBaseX.set(translateX.get());
        panBaseY.set(translateY.get());
        panOriginX.set(0);
        panOriginY.set(0);
        if (editing) {
          const s = scale.get();
          manipulating.set(
            editing.start(
              (event.x - event.translationX - translateX.get()) / s,
              (event.y - event.translationY - translateY.get()) / s,
              s,
            ),
          );
        }
      })
      .onUpdate((event) => {
        if (pinchActive.get()) return;
        if (editing && manipulating.get()) {
          editing.update(
            (event.x - translateX.get()) / scale.get(),
            (event.y - translateY.get()) / scale.get(),
          );
          return;
        }
        if (panNeedsRebase.get()) {
          if (!panActive.get()) {
            panActive.set(true);
            scheduleOnRN(markGestureStart);
          }
          cancelAnimation(translateX);
          cancelAnimation(translateY);
          panBaseX.set(translateX.get());
          panBaseY.set(translateY.get());
          panOriginX.set(event.translationX);
          panOriginY.set(event.translationY);
          panNeedsRebase.set(false);
          return;
        }
        const b = bounds.get();
        const s = scale.get();
        const minX = b.centerX - b.canvasWidth * s;
        const maxX = b.centerX;
        const minY = b.centerY - b.canvasHeight * s;
        const maxY = b.centerY;
        const rawX = panBaseX.get() + (event.translationX - panOriginX.get());
        const rawY = panBaseY.get() + (event.translationY - panOriginY.get());
        if (editing) {
          translateX.set(rawX);
          translateY.set(rawY);
          return;
        }
        translateX.set(rubberBand(rawX, minX, maxX, OVERSCROLL_MARGIN));
        translateY.set(rubberBand(rawY, minY, maxY, OVERSCROLL_MARGIN));
      })
      .onEnd((event, success) => {
        if (pinchActive.get()) return;
        if (editing) {
          if (manipulating.get()) {
            editing.finish(success);
            manipulating.set(false);
          }
          return;
        }
        const b = bounds.get();
        const s = scale.get();
        const minX = b.centerX - b.canvasWidth * s;
        const maxX = b.centerX;
        const minY = b.centerY - b.canvasHeight * s;
        const maxY = b.centerY;
        const currentX = translateX.get();
        const currentY = translateY.get();

        if (hadPinch.get()) {
          if (currentX < minX || currentX > maxX) {
            translateX.set(withSpring(clampPan(currentX, minX, maxX), SETTLE_SPRING));
          }
          if (currentY < minY || currentY > maxY) {
            translateY.set(withSpring(clampPan(currentY, minY, maxY), SETTLE_SPRING));
          }
          return;
        }

        if (currentX < minX || currentX > maxX) {
          translateX.set(withSpring(clampPan(currentX, minX, maxX), SETTLE_SPRING));
        } else {
          translateX.set(
            withDecay({
              clamp: [minX, maxX],
              deceleration: gestureMotion.panDeceleration,
              reduceMotion: ReduceMotion.System,
              velocity: event.velocityX,
            }),
          );
        }
        if (currentY < minY || currentY > maxY) {
          translateY.set(withSpring(clampPan(currentY, minY, maxY), SETTLE_SPRING));
        } else {
          translateY.set(
            withDecay({
              clamp: [minY, maxY],
              deceleration: gestureMotion.panDeceleration,
              reduceMotion: ReduceMotion.System,
              velocity: event.velocityY,
            }),
          );
        }
      })
      .onFinalize(() => {
        if (editing && manipulating.get()) {
          editing.finish(false);
          manipulating.set(false);
        }
        if (!panActive.get()) return;
        panActive.set(false);
        scheduleOnRN(markGestureEnd);
      });

    const pinch = Gesture.Pinch()
      .onStart((event) => {
        scheduleOnRN(markGestureStart);
        cancelAnimation(scale);
        cancelAnimation(translateX);
        cancelAnimation(translateY);
        if (editing && manipulating.get()) {
          editing.finish(false);
          manipulating.set(false);
        }
        pinchActive.set(true);
        hadPinch.set(true);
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
        const b = bounds.get();
        const startScale = pinchStartScale.get();
        const nextScale = rubberBandScale(startScale * event.scale, b.minScale, b.maxScale);
        const ratio = nextScale / startScale;
        scale.set(nextScale);
        translateX.set(event.focalX - (pinchStartFocalX.get() - pinchStartX.get()) * ratio);
        translateY.set(event.focalY - (pinchStartFocalY.get() - pinchStartY.get()) * ratio);
        pinchLastFocalX.set(event.focalX);
        pinchLastFocalY.set(event.focalY);
      })
      .onFinalize(() => {
        if (!pinchActive.get()) return;
        pinchActive.set(false);
        scheduleOnRN(markGestureEnd);
        panNeedsRebase.set(true);

        const b = bounds.get();
        const currentScale = scale.get();
        const targetScale = Math.min(b.maxScale, Math.max(b.minScale, currentScale));
        const focalX = pinchLastFocalX.get();
        const focalY = pinchLastFocalY.get();
        const targetRawX =
          targetScale !== currentScale
            ? focalX - (focalX - translateX.get()) * (targetScale / currentScale)
            : translateX.get();
        const targetRawY =
          targetScale !== currentScale
            ? focalY - (focalY - translateY.get()) * (targetScale / currentScale)
            : translateY.get();
        const targetX = editing
          ? targetRawX
          : clampPan(targetRawX, b.centerX - b.canvasWidth * targetScale, b.centerX);
        const targetY = editing
          ? targetRawY
          : clampPan(targetRawY, b.centerY - b.canvasHeight * targetScale, b.centerY);

        if (editing) editing.zoom(targetScale);
        if (targetScale !== currentScale) {
          scale.set(withSpring(targetScale, SETTLE_SPRING));
        }
        if (targetX !== translateX.get()) {
          translateX.set(withSpring(targetX, SETTLE_SPRING));
        }
        if (targetY !== translateY.get()) {
          translateY.set(withSpring(targetY, SETTLE_SPRING));
        }
      });

    if (editing) {
      const single = Gesture.Tap().onEnd((event, success) => {
        if (success)
          editing.tap(
            (event.x - translateX.get()) / scale.get(),
            (event.y - translateY.get()) / scale.get(),
            scale.get(),
            false,
          );
      });
      const double = Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((event, success) => {
          if (success)
            editing.tap(
              (event.x - translateX.get()) / scale.get(),
              (event.y - translateY.get()) / scale.get(),
              scale.get(),
              true,
            );
        });
      return Gesture.Race(Gesture.Simultaneous(pan, pinch), Gesture.Exclusive(double, single));
    }

    const reset = Gesture.Tap()
      .numberOfTaps(2)
      .onEnd(() => {
        const b = bounds.get();
        scale.set(withTiming(b.initialScale, CAMERA_TIMING));
        translateX.set(withTiming(b.initialX, CAMERA_TIMING));
        translateY.set(withTiming(b.initialY, CAMERA_TIMING));
      });

    return Gesture.Simultaneous(pan, pinch, reset);
  }, [
    bounds,
    editing,
    manipulating,
    hadPinch,
    markGestureEnd,
    markGestureStart,
    panActive,
    panBaseX,
    panBaseY,
    panNeedsRebase,
    panOriginX,
    panOriginY,
    pinchActive,
    pinchLastFocalX,
    pinchLastFocalY,
    pinchStartFocalX,
    pinchStartFocalY,
    pinchStartScale,
    pinchStartX,
    pinchStartY,
    scale,
    translateX,
    translateY,
  ]);

  // Convert top-left anchored coordinates into default center-origin transforms so Fabric never
  // desynchronizes `transformOrigin` across React commits.
  const contentStyle = useAnimatedStyle(() => {
    const { canvasHeight: h, canvasWidth: w } = bounds.get();
    const s = scale.get();
    return {
      transform: [
        { translateX: translateX.get() - (w / 2) * (1 - s) },
        { translateY: translateY.get() - (h / 2) * (1 - s) },
        { scale: s },
      ],
    };
  });

  return { contentStyle, gesture, shouldIgnorePress, scale, translateX, translateY };
}
