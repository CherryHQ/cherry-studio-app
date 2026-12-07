import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  runOnJS,
  type SharedValue,
  useAnimatedReaction,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';

import { effortSliderMagnetRadius, effortSliderSnapTiming } from '../utils/constants';
import {
  magnetize,
  nearestStopIndex,
  stopFraction,
  trackXToFraction,
} from '../utils/effortSliderMath';

type EffortSliderGestureConfig = {
  stopCount: number;
  initialIndex: number;
  disabled: boolean;
  reducedMotion: boolean;
  thumbCenterInset: number;
  /** Called on the JS thread whenever the drag crosses onto a new stop. */
  onStopChange?: (index: number) => void;
  /** Called on the JS thread once when the gesture succeeds. */
  onCommit: (index: number) => void;
  onCancel?: () => void;
};

export type EffortSliderGesture = {
  gesture: ReturnType<typeof Gesture.Pan>;
  /** Normalized thumb position, 0..1. */
  position: SharedValue<number>;
  /** Measured track width in dp; write from onLayout. */
  trackWidth: SharedValue<number>;
};

/**
 * Pan gesture with tap-to-seek, drag magnetism toward stops, and an ease-out
 * snap on release. Only a successful release commits the selection.
 */
export function useEffortSliderGesture({
  stopCount,
  initialIndex,
  disabled,
  reducedMotion,
  thumbCenterInset,
  onStopChange,
  onCommit,
  onCancel,
}: EffortSliderGestureConfig): EffortSliderGesture {
  const position = useSharedValue(stopFraction(initialIndex, stopCount));
  const activeStopIndex = useSharedValue(initialIndex);
  const committedStop = useSharedValue({ index: initialIndex, stopCount });
  const isPressed = useSharedValue(false);
  const trackWidth = useSharedValue(0);
  const notifyStopChange = useCommittedCallback((index: number) => onStopChange?.(index));
  const commit = useCommittedCallback(onCommit);
  const cancel = useCommittedCallback(() => onCancel?.());

  useAnimatedReaction(
    () => ({ index: initialIndex, stopCount }),
    (next, previous) => {
      committedStop.set(next);
      if (isPressed.get()) return;
      if (
        activeStopIndex.get() === next.index &&
        (!previous || previous.stopCount === next.stopCount)
      ) {
        return;
      }
      activeStopIndex.set(next.index);
      const target = stopFraction(next.index, next.stopCount);
      position.set(reducedMotion ? target : withTiming(target, effortSliderSnapTiming));
    },
  );

  const gesture = useMemo(() => {
    const seek = (x: number) => {
      'worklet';
      const width = Math.max(trackWidth.value, 1);
      const raw = trackXToFraction(x, width, thumbCenterInset);
      const snapIndex = nearestStopIndex(raw, stopCount);
      position.value = magnetize(raw, stopCount, effortSliderMagnetRadius);
      if (snapIndex !== activeStopIndex.value) {
        activeStopIndex.value = snapIndex;
        runOnJS(notifyStopChange)(snapIndex);
      }
    };

    return Gesture.Pan()
      .enabled(!disabled)
      .minDistance(0)
      .onBegin((event) => {
        'worklet';
        isPressed.value = true;
        seek(event.x);
      })
      .onUpdate((event) => {
        'worklet';
        seek(event.x);
      })
      .onFinalize((_event, success) => {
        'worklet';
        if (!isPressed.value) return;
        isPressed.value = false;
        const committed = committedStop.get();
        const target = success ? nearestStopIndex(position.value, stopCount) : committed.index;
        const targetFraction = stopFraction(target, success ? stopCount : committed.stopCount);
        if (reducedMotion) {
          position.value = targetFraction;
        } else {
          position.value = withTiming(targetFraction, effortSliderSnapTiming);
        }
        activeStopIndex.value = target;
        if (success) runOnJS(commit)(target);
        else runOnJS(cancel)();
      });
  }, [
    activeStopIndex,
    cancel,
    commit,
    committedStop,
    disabled,
    isPressed,
    notifyStopChange,
    position,
    reducedMotion,
    stopCount,
    thumbCenterInset,
    trackWidth,
  ]);

  return { gesture, position, trackWidth };
}
