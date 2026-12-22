import { useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';

import { DRAG_SLOP } from '../../utils/drag-slop';
import { useCommittedCallback } from '../../utils/use-committed-callback';

/** A drag may preview a value. Only release commits it. Vertical motion must
 * disqualify the tap even if the pan fails before it can claim the gesture. */
export function useChartGesture({
  enabled,
  onBegin,
  onPreview,
  onCancel,
  onSelect,
  onRelease,
}: {
  enabled: boolean;
  onBegin?: () => void;
  onPreview: (x: number) => void;
  onCancel: () => void;
  onSelect: (x: number) => void;
  onRelease?: (x: number) => void;
}) {
  const begin = useCommittedCallback(() => onBegin?.());
  const preview = useCommittedCallback(onPreview);
  const cancel = useCommittedCallback(onCancel);
  const release = useCommittedCallback((x: number) => onRelease?.(x));
  const select = useCommittedCallback(onSelect);
  return useMemo(() => {
    const tap = Gesture.Tap()
      .maxDistance(DRAG_SLOP)
      .enabled(enabled)
      .runOnJS(true)
      .onEnd((event, success) => {
        if (success) select(event.x);
      });
    const pan = Gesture.Pan()
      .enabled(enabled)
      .activeOffsetX([-DRAG_SLOP, DRAG_SLOP])
      .failOffsetY([-DRAG_SLOP, DRAG_SLOP])
      .runOnJS(true)
      .onBegin(begin)
      .onStart((event) => preview(event.x))
      .onUpdate((event) => preview(event.x))
      .onEnd((event, success) => {
        if (success) release(event.x);
        else cancel();
      });
    return Gesture.Race(pan, tap);
  }, [begin, cancel, enabled, preview, release, select]);
}
