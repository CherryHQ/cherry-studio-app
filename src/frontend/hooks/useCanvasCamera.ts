import { useEffect, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withTiming,
} from 'react-native-reanimated';

const OVERSCROLL_MARGIN = 48;
const CAMERA_TIMING = { duration: 240, reduceMotion: ReduceMotion.System } as const;

export type UseCanvasCameraOptions = {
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
  const savedX = useSharedValue(initialX);
  const savedY = useSharedValue(initialY);
  const pinchStartScale = useSharedValue(initialScale);
  const pinchStartX = useSharedValue(initialX);
  const pinchStartY = useSharedValue(initialY);
  const pinchStartFocalX = useSharedValue(0);
  const pinchStartFocalY = useSharedValue(0);

  const clampPanX = (value: number, s: number) => {
    'worklet';
    const min = centerX - canvasWidth * s;
    const max = centerX;
    return Math.min(max, Math.max(min, value));
  };
  const clampPanY = (value: number, s: number) => {
    'worklet';
    const min = centerY - canvasHeight * s;
    const max = centerY;
    return Math.min(max, Math.max(min, value));
  };

  const focusX = focusPoint?.x;
  const focusY = focusPoint?.y;
  const previousItemCount = useRef(itemCount);
  const previousViewport = useRef({ viewportHeight, viewportWidth });
  useEffect(() => {
    const itemAdded = itemCount > previousItemCount.current;
    previousItemCount.current = itemCount;
    const viewportChanged =
      previousViewport.current.viewportWidth !== viewportWidth ||
      previousViewport.current.viewportHeight !== viewportHeight;
    previousViewport.current = { viewportHeight, viewportWidth };

    const s = scale.value;
    const minX = centerX - canvasWidth * s;
    const maxX = centerX;
    const minY = centerY - canvasHeight * s;
    const maxY = centerY;

    if (itemAdded && focusX !== undefined && focusY !== undefined) {
      const targetX = Math.min(maxX, Math.max(minX, centerX - focusX * s));
      const targetY = Math.min(maxY, Math.max(minY, centerY - focusY * s));
      translateX.value = withTiming(targetX, CAMERA_TIMING);
      translateY.value = withTiming(targetY, CAMERA_TIMING);
      savedX.value = targetX;
      savedY.value = targetY;
      return;
    }

    if (viewportChanged) {
      const clampedX = Math.min(maxX, Math.max(minX, translateX.value));
      const clampedY = Math.min(maxY, Math.max(minY, translateY.value));
      if (clampedX !== translateX.value) {
        translateX.value = withTiming(clampedX, CAMERA_TIMING);
        savedX.value = clampedX;
      }
      if (clampedY !== translateY.value) {
        translateY.value = withTiming(clampedY, CAMERA_TIMING);
        savedY.value = clampedY;
      }
    }
  }, [
    canvasHeight,
    canvasWidth,
    centerX,
    centerY,
    focusX,
    focusY,
    itemCount,
    savedX,
    savedY,
    scale,
    translateX,
    translateY,
    viewportHeight,
    viewportWidth,
  ]);

  const pan = Gesture.Pan()
    .minDistance(4)
    .maxPointers(1)
    .onStart(() => {
      cancelAnimation(translateX);
      cancelAnimation(translateY);
      savedX.value = translateX.value;
      savedY.value = translateY.value;
    })
    .onUpdate((event) => {
      const s = scale.value;
      const minX = centerX - canvasWidth * s - OVERSCROLL_MARGIN;
      const maxX = centerX + OVERSCROLL_MARGIN;
      const minY = centerY - canvasHeight * s - OVERSCROLL_MARGIN;
      const maxY = centerY + OVERSCROLL_MARGIN;
      translateX.value = Math.min(maxX, Math.max(minX, savedX.value + event.translationX));
      translateY.value = Math.min(maxY, Math.max(minY, savedY.value + event.translationY));
    })
    .onEnd((event) => {
      const s = scale.value;
      const minX = centerX - canvasWidth * s;
      const maxX = centerX;
      const minY = centerY - canvasHeight * s;
      const maxY = centerY;
      if (translateX.value < minX || translateX.value > maxX) {
        const clampedX = clampPanX(translateX.value, s);
        savedX.value = clampedX;
        translateX.value = withTiming(clampedX, CAMERA_TIMING);
      } else {
        translateX.value = withDecay(
          {
            clamp: [minX, maxX],
            deceleration: 0.994,
            reduceMotion: ReduceMotion.System,
            velocity: event.velocityX,
          },
          (finished) => {
            if (finished) savedX.value = translateX.value;
          },
        );
      }
      if (translateY.value < minY || translateY.value > maxY) {
        const clampedY = clampPanY(translateY.value, s);
        savedY.value = clampedY;
        translateY.value = withTiming(clampedY, CAMERA_TIMING);
      } else {
        translateY.value = withDecay(
          {
            clamp: [minY, maxY],
            deceleration: 0.994,
            reduceMotion: ReduceMotion.System,
            velocity: event.velocityY,
          },
          (finished) => {
            if (finished) savedY.value = translateY.value;
          },
        );
      }
    });

  const pinch = Gesture.Pinch()
    .onStart((event) => {
      cancelAnimation(scale);
      cancelAnimation(translateX);
      cancelAnimation(translateY);
      pinchStartScale.value = scale.value;
      pinchStartX.value = translateX.value;
      pinchStartY.value = translateY.value;
      pinchStartFocalX.value = event.focalX;
      pinchStartFocalY.value = event.focalY;
    })
    .onUpdate((event) => {
      const nextScale = Math.min(maxScale, Math.max(minScale, pinchStartScale.value * event.scale));
      const ratio = nextScale / pinchStartScale.value;
      scale.value = nextScale;
      translateX.value = event.focalX - (pinchStartFocalX.value - pinchStartX.value) * ratio;
      translateY.value = event.focalY - (pinchStartFocalY.value - pinchStartY.value) * ratio;
    })
    .onEnd(() => {
      const s = scale.value;
      const clampedX = clampPanX(translateX.value, s);
      const clampedY = clampPanY(translateY.value, s);
      savedX.value = clampedX;
      savedY.value = clampedY;
      if (clampedX !== translateX.value) translateX.value = withTiming(clampedX, CAMERA_TIMING);
      if (clampedY !== translateY.value) translateY.value = withTiming(clampedY, CAMERA_TIMING);
    });

  const reset = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      scale.value = withTiming(initialScale, CAMERA_TIMING);
      translateX.value = withTiming(initialX, CAMERA_TIMING);
      translateY.value = withTiming(initialY, CAMERA_TIMING);
      savedX.value = initialX;
      savedY.value = initialY;
    });

  const gesture = Gesture.Simultaneous(pan, pinch, reset);
  // Scale around the content's top-left corner so node coordinates stay simple.
  const contentStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  return { contentStyle, gesture };
}
