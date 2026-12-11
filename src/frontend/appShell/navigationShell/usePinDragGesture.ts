import { haptics } from '@cherrystudio/ui/haptics';
import { use, useCallback, useEffect, useMemo } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { NavigationPinTabId } from '@/shared/data/preference/preferenceSchema';

import { resolveDragMetrics, sameDragMetrics } from './dragMetrics';
import {
  type NavDragMetrics,
  NavigationShellDragContext,
  useNavigationShellActions,
} from './state';

const LONG_PRESS_DURATION_MS = 350;
const DRAG_MOVE_THRESHOLD = 8;

type UsePinDragGestureOptions = {
  onArmedChange?: (armed: boolean) => void;
};

/** Shared long-press popover + drag gesture for dock middle tabs and 「更多」 module cards. */
export function usePinDragGesture(
  id: NavigationPinTabId,
  source: 'dock' | 'more',
  options?: UsePinDragGestureOptions,
) {
  const { endDrag, openPinPopover } = useNavigationShellActions();
  const controller = use(NavigationShellDragContext);
  if (!controller) throw new Error('usePinDragGesture requires NavigationShellProvider');
  const { activateDrag, dragDockRect, dragLayout, dragPosition, updateDragMetrics } = controller;
  const gestureState = useSharedValue<'armed' | NavDragMetrics | null>(null);
  const onArmedChange = options?.onArmedChange;

  const armGesture = useCallback(() => {
    haptics.light();
    onArmedChange?.(true);
  }, [onArmedChange]);

  const beginDrag = useCallback(
    (metrics: NavDragMetrics) => {
      onArmedChange?.(false);
      activateDrag(id, source, metrics);
    },
    [activateDrag, id, onArmedChange, source],
  );

  const finishGesture = useCallback(
    (wasDragging: boolean, success: boolean, popover?: { x: number; y: number }) => {
      onArmedChange?.(false);
      if (wasDragging) endDrag(success);
      else if (success && popover) openPinPopover({ id, source, ...popover });
    },
    [endDrag, id, onArmedChange, openPinPopover, source],
  );

  useEffect(
    () => () => {
      const current = gestureState.get();
      if (current && current !== 'armed') {
        gestureState.set(null);
        endDrag(false);
      }
    },
    [gestureState, endDrag],
  );

  return useMemo(
    () =>
      Gesture.Pan()
        .activateAfterLongPress(LONG_PRESS_DURATION_MS)
        .shouldCancelWhenOutside(false)
        .onStart(() => {
          'worklet';
          gestureState.set('armed');
          scheduleOnRN(armGesture);
        })
        .onUpdate((event) => {
          'worklet';
          const previous = gestureState.get();
          if (
            !previous ||
            (previous === 'armed' &&
              Math.hypot(event.translationX, event.translationY) < DRAG_MOVE_THRESHOLD)
          )
            return;

          const { absoluteX: x, absoluteY: y } = event;
          dragPosition.x.set(x);
          dragPosition.y.set(y);
          const { orientation, pinnedCount, removableTabs } = dragLayout.get();
          const metrics = resolveDragMetrics(
            dragDockRect.get(),
            pinnedCount,
            source,
            x,
            y,
            orientation,
            removableTabs.includes(id),
          );
          if (previous === 'armed' || !sameDragMetrics(previous, metrics)) {
            gestureState.set(metrics);
            if (previous === 'armed') scheduleOnRN(beginDrag, metrics);
            else scheduleOnRN(updateDragMetrics, metrics);
          }
        })
        .onEnd((event, success) => {
          'worklet';
          const current = gestureState.get();
          if (!current) return;
          gestureState.set(null);
          if (current === 'armed' && success) {
            scheduleOnRN(finishGesture, false, true, { x: event.absoluteX, y: event.absoluteY });
          } else {
            scheduleOnRN(finishGesture, current !== 'armed', Boolean(success));
          }
        })
        .onFinalize(() => {
          'worklet';
          const current = gestureState.get();
          if (!current) return;
          gestureState.set(null);
          scheduleOnRN(finishGesture, current !== 'armed', false);
        }),
    [
      armGesture,
      beginDrag,
      dragDockRect,
      dragLayout,
      dragPosition,
      finishGesture,
      gestureState,
      id,
      source,
      updateDragMetrics,
    ],
  );
}
