import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  type SharedValue,
  useAnimatedReaction,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useCommittedCallback } from '../../utils/use-committed-callback';
import { effortSliderMagnetRadius, effortSliderSnapTiming } from './constants';
import { magnetize, nearestStopIndex, stopFraction, trackXToFraction } from './effort-slider-math';

type EffortSliderGestureConfig = {
  stopCount: number;
  initialIndex: number;
  disabled: boolean;
  reducedMotion: boolean;
  thumbCenterInset: number;
  /** Called on the JS thread when an active drag or successful tap reaches a new stop. */
  onStopChange?: (index: number, isDragging: boolean) => void;
  /** Called on the JS thread once when the gesture succeeds. */
  onCommit: (index: number) => void;
  onCancel?: () => void;
};

export type EffortSliderGesture = {
  gesture: ReturnType<typeof Gesture.Simultaneous>;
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
  const didActivate = useSharedValue(false);
  const didCommit = useSharedValue(false);
  const panEnded = useSharedValue(false);
  const tapEnded = useSharedValue(false);
  const trackWidth = useSharedValue(0);
  const notifyStopChange = useCommittedCallback((index: number, isDragging: boolean) =>
    onStopChange?.(index, isDragging),
  );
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
    const indexForX = (x: number) => {
      'worklet';
      const width = Math.max(trackWidth.value, 1);
      const raw = trackXToFraction(x, width, thumbCenterInset);
      return { raw, snapIndex: nearestStopIndex(raw, stopCount) };
    };

    const seek = (x: number) => {
      'worklet';
      const { raw, snapIndex } = indexForX(x);
      position.value = magnetize(raw, stopCount, effortSliderMagnetRadius);
      if (snapIndex !== activeStopIndex.value) {
        activeStopIndex.value = snapIndex;
        scheduleOnRN(notifyStopChange, snapIndex, didActivate.value);
      }
      return snapIndex;
    };

    const finish = (target: number, targetStopCount: number, committed: boolean) => {
      'worklet';
      isPressed.value = false;
      didCommit.value = committed;
      const targetFraction = stopFraction(target, targetStopCount);
      if (position.value !== targetFraction) {
        position.value = reducedMotion
          ? targetFraction
          : withTiming(targetFraction, effortSliderSnapTiming);
      }
      activeStopIndex.value = target;
      if (committed) scheduleOnRN(commit, target);
      else if (didActivate.value) scheduleOnRN(cancel);
    };

    const pan = Gesture.Pan()
      .enabled(!disabled)
      .minDistance(0)
      .onBegin(() => {
        'worklet';
        isPressed.value = true;
        didActivate.value = false;
        didCommit.value = false;
        panEnded.value = false;
        tapEnded.value = false;
      })
      .onStart((event) => {
        'worklet';
        didActivate.value = true;
        seek(event.x);
      })
      .onUpdate((event) => {
        'worklet';
        seek(event.x);
      })
      .onFinalize((_event, success) => {
        'worklet';
        panEnded.value = true;
        if (!isPressed.value || didCommit.value) return;
        if (success && didActivate.value) {
          finish(nearestStopIndex(position.value, stopCount), stopCount, true);
          return;
        }
        // On Android a quick tap ends Pan as failed without activating; wait for Tap to settle.
        if (didActivate.value || tapEnded.value) {
          const committed = committedStop.get();
          finish(committed.index, committed.stopCount, false);
        }
      });

    const tap = Gesture.Tap()
      .enabled(!disabled)
      .onEnd((event, success) => {
        'worklet';
        if (!success || didActivate.value || didCommit.value) return;
        finish(seek(event.x), stopCount, true);
      })
      .onFinalize((_event, success) => {
        'worklet';
        tapEnded.value = true;
        if (
          !success &&
          isPressed.value &&
          !didActivate.value &&
          !didCommit.value &&
          panEnded.value
        ) {
          const committed = committedStop.get();
          finish(committed.index, committed.stopCount, false);
        }
      });

    return Gesture.Simultaneous(pan, tap);
  }, [
    activeStopIndex,
    cancel,
    commit,
    committedStop,
    didActivate,
    didCommit,
    disabled,
    isPressed,
    notifyStopChange,
    panEnded,
    position,
    reducedMotion,
    stopCount,
    tapEnded,
    thumbCenterInset,
    trackWidth,
  ]);

  return { gesture, position, trackWidth };
}
