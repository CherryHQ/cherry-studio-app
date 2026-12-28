type ScrollPhase = 'idle' | 'dragging' | 'momentum';

/** The scroll surface owns drag/momentum facts and cancellation for its current touch. */
export function createScrollInteraction() {
  let phase: ScrollPhase = 'idle';
  let touchBlocked = false;
  let hasObservedTouch = false;
  let phaseObservedByTouch = false;
  const isActive = () => phase !== 'idle';

  return {
    isActive,
    isRecognitionBlocked: () => isActive() || touchBlocked,
    beginTouch(touchCount = 1) {
      if (touchCount <= 1) {
        // A fresh single-pointer touch cannot belong to a previously observed drag or
        // momentum phase, so recover if the native ScrollView dropped its end event.
        if (phaseObservedByTouch) {
          phase = 'idle';
          phaseObservedByTouch = false;
        }
        touchBlocked = isActive();
      }
      hasObservedTouch = true;
      if (phase !== 'idle') {
        phaseObservedByTouch = true;
      }
    },
    endTouch(remainingTouches = 0) {
      if (remainingTouches > 0) return;
      hasObservedTouch = false;
      // Touching a coasting ScrollView physically stops momentum; on Android,
      // cancelPostTouchScrolling() omits onMomentumScrollEnd when no new drag begins.
      if (phase === 'momentum' && phaseObservedByTouch) {
        phase = 'idle';
        phaseObservedByTouch = false;
      }
    },
    cancelTouch() {
      // Do not clear hasObservedTouch or an active drag: native scroll interception cancels RN
      // touches right before onScrollBeginDrag, and a committed long press cancels RN touches
      // without ending any scroll state.
      if (phase === 'momentum' && phaseObservedByTouch) {
        phase = 'idle';
        phaseObservedByTouch = false;
      }
    },
    beginDrag() {
      phase = 'dragging';
      phaseObservedByTouch = hasObservedTouch;
      hasObservedTouch = false;
      touchBlocked = true;
    },
    endDrag() {
      if (phase === 'dragging') {
        phase = 'idle';
        phaseObservedByTouch = false;
      }
    },
    beginMomentum() {
      phase = 'momentum';
      phaseObservedByTouch = false;
      hasObservedTouch = false;
      touchBlocked = true;
    },
    endMomentum() {
      if (phase === 'momentum') {
        phase = 'idle';
        phaseObservedByTouch = false;
      }
    },
  };
}

/** Consumers can observe scroll ownership, but only the boundary can change it. */
export type ScrollInteraction = Pick<
  ReturnType<typeof createScrollInteraction>,
  'isActive' | 'isRecognitionBlocked'
>;
