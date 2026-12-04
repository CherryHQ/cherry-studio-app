import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;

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

  const resetZoom = () => {
    'worklet';
    scale.value =
      resetNotification === 'animation-end'
        ? withTiming(1, undefined, (finished) => {
            if (finished) runOnJS(onZoomChange)(false);
          })
        : withTiming(1);
    savedScale.value = 1;
    translateX.value = withTiming(0);
    translateY.value = withTiming(0);
    savedX.value = 0;
    savedY.value = 0;
    if (resetNotification === 'immediate') runOnJS(onZoomChange)(false);
  };

  const settlePan = () => {
    'worklet';
    const maxX = (width * (scale.value - 1)) / 2;
    const maxY = (height * (scale.value - 1)) / 2;
    translateX.value = Math.min(maxX, Math.max(-maxX, translateX.value));
    translateY.value = Math.min(maxY, Math.max(-maxY, translateY.value));
    savedX.value = translateX.value;
    savedY.value = translateY.value;
  };

  const panBy = (x: number, y: number) => {
    'worklet';
    translateX.value = savedX.value + x;
    translateY.value = savedY.value + y;
  };

  const pinch = Gesture.Pinch()
    .onUpdate((event) => {
      scale.value = Math.max(1, savedScale.value * event.scale);
    })
    .onEnd(() => {
      const next = Math.min(MAX_SCALE, Math.max(1, scale.value));
      if (next <= 1) {
        resetZoom();
        return;
      }
      scale.value = withTiming(next);
      savedScale.value = next;
      settlePan();
      runOnJS(onZoomChange)(true);
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((event) => {
      if (scale.value > 1) {
        resetZoom();
        return;
      }
      const maxX = (width * (DOUBLE_TAP_SCALE - 1)) / 2;
      const maxY = (height * (DOUBLE_TAP_SCALE - 1)) / 2;
      const targetX = Math.min(
        maxX,
        Math.max(-maxX, -(event.x - width / 2) * (DOUBLE_TAP_SCALE - 1)),
      );
      const targetY = Math.min(
        maxY,
        Math.max(-maxY, -(event.y - height / 2) * (DOUBLE_TAP_SCALE - 1)),
      );
      scale.value = withTiming(DOUBLE_TAP_SCALE);
      savedScale.value = DOUBLE_TAP_SCALE;
      translateX.value = withTiming(targetX);
      translateY.value = withTiming(targetY);
      savedX.value = targetX;
      savedY.value = targetY;
      runOnJS(onZoomChange)(true);
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  return { animatedStyle, doubleTap, panBy, pinch, scale, settlePan, translateX, translateY };
}
