import { useCallback, useLayoutEffect, useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  type DerivedValue,
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { gestureMotion } from '../../motion/tokens';
import { useCommittedCallback } from '../../utils/use-committed-callback';
import type { fitImageViewport } from './image-coordinates';

const RESET_THRESHOLD = 1.01;
const MAX_SCALE = 4;
const PINCH_MIN_OVERSCALE = 0.85;
const PINCH_MAX_OVERSCALE = 1.15;
const DOUBLE_TAP_SCALE = 2.5;
const ZOOM_SPRING = { ...gestureMotion.zoomSettle, reduceMotion: ReduceMotion.System } as const;
const ZOOM_TIMING = {
  duration: gestureMotion.duration,
  reduceMotion: ReduceMotion.System,
} as const;

type ImageViewport = ReturnType<typeof fitImageViewport> & {
  frame: { height: number; width: number };
};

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

function clampPan(offset: number, limit?: number) {
  'worklet';
  if (limit === undefined) return offset;
  return limit === 0 ? 0 : Math.min(limit, Math.max(-limit, offset));
}

type PanPosition = { x: number; y: number; scale: number; maxX?: number; maxY?: number };

function visibleOffset(
  offset: number,
  position: PanPosition,
  axis: 'maxX' | 'maxY',
  zoom: number,
  viewport?: ImageViewport,
) {
  'worklet';
  const limit = position[axis];
  if (limit === undefined || !viewport || position.scale === 1 || zoom === position.scale) {
    return clampPan(offset, limit);
  }
  // The destination can fit even while the picture is still too small for this offset.
  const current =
    axis === 'maxX'
      ? panLimit(viewport.frame.width, zoom, viewport.imageWidth)
      : panLimit(viewport.height, zoom, viewport.imageHeight);
  return clampPan(offset, Math.min(current, limit));
}

function useVisibleOffset(
  offset: SharedValue<number>,
  position: SharedValue<PanPosition> | undefined,
  axis: 'maxX' | 'maxY',
  zoom: SharedValue<number> | undefined,
  viewport?: DerivedValue<ImageViewport>,
) {
  const animated = position && offset;
  const visible = useDerivedValue(() => {
    if (!animated || !position || !zoom) return 0;
    return visibleOffset(animated.get(), position.get(), axis, zoom.get(), viewport?.get());
  });
  return position ? visible : offset;
}

// A wider viewport must not pull a returning image back out from the center.
function tightenReset(position: SharedValue<PanPosition>, viewport: ImageViewport, zoom: number) {
  'worklet';
  const saved = position.get();
  const bounds = panLimits(viewport.frame.width, viewport.height, zoom, viewport);
  const maxX = Math.min(saved.maxX ?? Infinity, bounds.maxX);
  const maxY = Math.min(saved.maxY ?? Infinity, bounds.maxY);
  if (maxX !== saved.maxX || maxY !== saved.maxY) position.set({ ...saved, maxX, maxY });
}

function resizeDrag(translation: SharedValue<number>, origin: number, limit: number) {
  'worklet';
  const current = translation.get();
  const target = clampPan(current, limit);
  if (target !== current) translation.set(target);
  return origin + (target - current);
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
  viewport?: DerivedValue<ImageViewport>;
  onZoomChange: (zoomed: boolean) => void;
  resetNotification: 'immediate' | 'animation-end';
}) {
  const scale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  // The origin of the active gesture, otherwise the destination it is settling towards.
  const savedPan = useSharedValue<PanPosition>({ x: 0, y: 0, scale: 1 });
  const pinchActive = useSharedValue(false);
  const panMode = useSharedValue<'idle' | 'swipe' | 'zoom' | 'rebase'>('idle');
  const panOriginX = useSharedValue(0);
  const panOriginY = useSharedValue(0);
  const wasZoomed = useSharedValue(false);
  const pinchStartFocalX = useSharedValue(0);
  const pinchStartFocalY = useSharedValue(0);
  const pinchLastFocalX = useSharedValue(0);
  const pinchLastFocalY = useSharedValue(0);

  const dimensions = useSharedValue({ height, width });
  const resetNotificationShared = useSharedValue(resetNotification);
  useLayoutEffect(() => {
    if (!viewport) dimensions.set({ height, width });
    resetNotificationShared.set(resetNotification);
  }, [dimensions, height, resetNotification, resetNotificationShared, viewport, width]);

  const notifyZoomChange = useCommittedCallback(onZoomChange);

  useAnimatedReaction(
    () => viewport?.get(),
    (current, previous) => {
      if (!current || !previous) return;
      if (
        current.frame.width === previous.frame.width &&
        current.height === previous.height &&
        current.imageWidth === previous.imageWidth &&
        current.imageHeight === previous.imageHeight
      )
        return;

      const mode = panMode.get();
      if (current.height === 0) {
        if (pinchActive.get() || mode === 'zoom') {
          // A gesture may have interrupted a rebound outside the resting zoom range.
          const zoom = savedPan.get().scale;
          pinchActive.set(false);
          scale.set(zoom <= RESET_THRESHOLD ? 1 : Math.min(MAX_SCALE, zoom));
          if (zoom <= RESET_THRESHOLD && wasZoomed.get()) {
            wasZoomed.set(false);
            scheduleOnRN(notifyZoomChange, false);
          }
        }
        panMode.set(scale.get() > 1 && (mode === 'zoom' || mode === 'rebase') ? 'rebase' : 'idle');
        translateX.set(0);
        translateY.set(0);
        savedPan.set({ x: 0, y: 0, scale: scale.get() });
        return;
      }
      if (pinchActive.get()) return;
      const saved = savedPan.get();
      // A reset ends at zero, but its moving offset still needs the live scale at a new edge.
      if (mode !== 'zoom' && saved.scale === 1) {
        if (scale.get() > 1) tightenReset(savedPan, current, scale.get());
        return;
      }
      const { maxX, maxY } = panLimits(current.frame.width, current.height, saved.scale, current);
      if (mode === 'zoom') {
        // Shift the origin by the correction so the next finger delta stays continuous.
        const x = resizeDrag(translateX, saved.x, maxX);
        const y = resizeDrag(translateY, saved.y, maxY);
        if (x !== saved.x || y !== saved.y) savedPan.set({ x, y, scale: saved.scale });
        return;
      }
      const x = clampPan(saved.x, maxX);
      const y = clampPan(saved.y, maxY);
      // A pan can still be springing back from outside the new bounds at a settled scale.
      if (
        x !== saved.x ||
        y !== saved.y ||
        scale.get() !== saved.scale ||
        Math.abs(translateX.get()) > maxX ||
        Math.abs(translateY.get()) > maxY
      ) {
        savedPan.set({
          x,
          y,
          scale: saved.scale,
          maxX: Math.min(saved.maxX ?? Infinity, maxX),
          maxY: Math.min(saved.maxY ?? Infinity, maxY),
        });
      }
    },
  );

  const viewportZoom = viewport && scale;
  useAnimatedReaction(
    () => viewportZoom?.get(),
    (zoom) => {
      if (!viewport || zoom === undefined) return;
      const saved = savedPan.get();
      if (saved.scale === 1 && saved.maxX !== undefined) {
        tightenReset(savedPan, viewport.get(), zoom);
      }
    },
  );

  const interruptZoom = useCallback(() => {
    'worklet';
    cancelAnimation(scale);
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    const saved = savedPan.get();
    const fit = viewport?.get();
    const x = visibleOffset(translateX.get(), saved, 'maxX', scale.get(), fit);
    const y = visibleOffset(translateY.get(), saved, 'maxY', scale.get(), fit);
    if (x !== translateX.get()) translateX.set(x);
    if (y !== translateY.get()) translateY.set(y);
    savedPan.set({ x, y, scale: scale.get() });
  }, [savedPan, scale, translateX, translateY, viewport]);

  const resetZoom = useCallback(() => {
    'worklet';
    const { maxX, maxY } = savedPan.get();
    if (maxX !== undefined || maxY !== undefined) interruptZoom();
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
    savedPan.set({ x: 0, y: 0, scale: 1 });
  }, [
    interruptZoom,
    notifyZoomChange,
    resetNotificationShared,
    savedPan,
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
    interruptZoom();
    panMode.set('zoom');
    panOriginX.set(0);
    panOriginY.set(0);
  }, [interruptZoom, panMode, panOriginX, panOriginY, pinchActive, scale, viewport]);

  const settleZoom = useCallback(
    (x: number, y: number, zoom: number) => {
      'worklet';
      const fit = viewport?.get();
      const frame = fit?.frame ?? dimensions.get();
      const { maxX, maxY } = panLimits(frame.width, frame.height, zoom, fit);
      const targetX = clampPan(x, maxX);
      const targetY = clampPan(y, maxY);
      savedPan.set({ x: targetX, y: targetY, scale: zoom });
      if (zoom !== scale.get()) scale.set(withSpring(zoom, ZOOM_SPRING));
      if (targetX !== translateX.get()) translateX.set(withSpring(targetX, ZOOM_SPRING));
      if (targetY !== translateY.get()) translateY.set(withSpring(targetY, ZOOM_SPRING));
    },
    [dimensions, savedPan, scale, translateX, translateY, viewport],
  );

  const settlePan = useCallback(() => {
    'worklet';
    const mode = panMode.get();
    if (pinchActive.get() || mode === 'idle') return;
    panMode.set('idle');
    if (mode === 'swipe') return viewport?.get().height ? 'swipe' : undefined;
    // No new drag followed the pinch. Its spring still owns the destination.
    if (mode === 'rebase') return;
    const zoom = scale.get();
    if (zoom <= RESET_THRESHOLD) {
      resetZoom();
      return;
    }
    settleZoom(translateX.get(), translateY.get(), Math.min(MAX_SCALE, zoom));
  }, [panMode, pinchActive, resetZoom, scale, settleZoom, translateX, translateY, viewport]);

  const panBy = useCallback(
    (x: number, y: number) => {
      'worklet';
      const mode = panMode.get();
      if (mode === 'idle' || mode === 'swipe' || pinchActive.get() || viewport?.get().height === 0)
        return;
      if (mode === 'rebase') {
        interruptZoom();
        panOriginX.set(x);
        panOriginY.set(y);
        panMode.set('zoom');
        return;
      }
      const origin = savedPan.get();
      translateX.set(origin.x + (x - panOriginX.get()));
      translateY.set(origin.y + (y - panOriginY.get()));
    },
    [
      interruptZoom,
      panMode,
      panOriginX,
      panOriginY,
      pinchActive,
      savedPan,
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
          interruptZoom();
          pinchActive.set(true);
          pinchStartFocalX.set(event.focalX);
          pinchStartFocalY.set(event.focalY);
          pinchLastFocalX.set(event.focalX);
          pinchLastFocalY.set(event.focalY);
        })
        .onUpdate((event) => {
          if (!pinchActive.get() || event.numberOfPointers < 2) return;
          const { height: h, width: w } = viewport?.get().frame ?? dimensions.get();
          const cx = w / 2;
          const cy = h / 2;
          const start = savedPan.get();
          const nextScale = Math.min(
            MAX_SCALE * PINCH_MAX_OVERSCALE,
            Math.max(PINCH_MIN_OVERSCALE, start.scale * event.scale),
          );
          const ratio = nextScale / start.scale;
          scale.set(nextScale);
          translateX.set(event.focalX - cx - (pinchStartFocalX.get() - cx - start.x) * ratio);
          translateY.set(event.focalY - cy - (pinchStartFocalY.get() - cy - start.y) * ratio);
          pinchLastFocalX.set(event.focalX);
          pinchLastFocalY.set(event.focalY);
        })
        .onFinalize(() => {
          if (!pinchActive.get()) return;
          pinchActive.set(false);
          const currentScale = scale.get();
          panMode.set(viewport && currentScale <= RESET_THRESHOLD ? 'idle' : 'rebase');
          if (currentScale <= RESET_THRESHOLD) {
            resetZoom();
            return;
          }
          const { height: h, width: w } = viewport?.get().frame ?? dimensions.get();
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
          settleZoom(rawX, rawY, targetScale);
          if (!wasZoomed.get()) {
            wasZoomed.set(true);
            scheduleOnRN(notifyZoomChange, true);
          }
        }),
    [
      dimensions,
      interruptZoom,
      notifyZoomChange,
      panMode,
      pinchActive,
      pinchLastFocalX,
      pinchLastFocalY,
      pinchStartFocalX,
      pinchStartFocalY,
      resetZoom,
      savedPan,
      scale,
      settleZoom,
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
          const fit = viewport?.get();
          if (fit?.height === 0) return;
          if (scale.get() > 1) {
            resetZoom();
            return;
          }
          const { height: h, width: w } = fit?.frame ?? dimensions.get();
          const { maxX, maxY } = panLimits(w, h, DOUBLE_TAP_SCALE, fit);
          const targetX = clampPan(-(event.x - w / 2) * (DOUBLE_TAP_SCALE - 1), maxX);
          const targetY = clampPan(-(event.y - h / 2) * (DOUBLE_TAP_SCALE - 1), maxY);
          scale.set(withTiming(DOUBLE_TAP_SCALE, ZOOM_TIMING));
          translateX.set(withTiming(targetX, ZOOM_TIMING));
          translateY.set(withTiming(targetY, ZOOM_TIMING));
          savedPan.set({ x: targetX, y: targetY, scale: DOUBLE_TAP_SCALE });
          if (!wasZoomed.get()) {
            wasZoomed.set(true);
            scheduleOnRN(notifyZoomChange, true);
          }
        }),
    [
      dimensions,
      notifyZoomChange,
      resetZoom,
      savedPan,
      scale,
      translateX,
      translateY,
      viewport,
      wasZoomed,
    ],
  );

  // Register the projected offsets after the resize reaction so styles see the new edges.
  const visibleX = useVisibleOffset(
    translateX,
    viewport && savedPan,
    'maxX',
    viewportZoom,
    viewport,
  );
  const visibleY = useVisibleOffset(
    translateY,
    viewport && savedPan,
    'maxY',
    viewportZoom,
    viewport,
  );
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: visibleX.get() },
      { translateY: visibleY.get() },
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
    translateX: visibleX,
    translateY: visibleY,
  };
}
