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
        runOnJS(notifyStopChange)(snapIndex);
      }
    };

    const finish = (target: number, targetStopCount: number, committed: boolean) => {
      'worklet';
      isPressed.value = false;
      didCommit.value = committed;
      const targetFraction = stopFraction(target, targetStopCount);
      if (reducedMotion) {
        position.value = targetFraction;
      } else {
        position.value = withTiming(targetFraction, effortSliderSnapTiming);
      }
      activeStopIndex.value = target;
      if (committed) runOnJS(commit)(target);
      else runOnJS(cancel)();
    };

    const pan = Gesture.Pan()
      .enabled(!disabled)
      .minDistance(0)
      .onBegin((event) => {
        'worklet';
        isPressed.value = true;
        didActivate.value = false;
        didCommit.value = false;
        panEnded.value = false;
        tapEnded.value = false;
        seek(event.x);
      })
      .onStart(() => {
        'worklet';
        didActivate.value = true;
      })
      .onUpdate((event) => {
        'worklet';
        seek(event.x);
      })
      .onFinalize((_event, success) => {
        'worklet';
        panEnded.value = true;
        if (!isPressed.value || didCommit.value) return;
        if (success) {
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
        const { snapIndex } = indexForX(event.x);
        if (snapIndex !== activeStopIndex.value) {
          activeStopIndex.value = snapIndex;
          runOnJS(notifyStopChange)(snapIndex);
        }
        finish(snapIndex, stopCount, true);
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
