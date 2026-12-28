type ScrollPhase = 'idle' | 'dragging' | 'momentum';

/** The scroll surface owns drag/momentum facts and cancellation for its current touch. */
export function createScrollInteraction() {
  let phase: ScrollPhase = 'idle';
  let touchBlocked = false;
  let hasObservedTouch = false;
  let phaseObservedByTouch = false;
  let unclosedMomentum = false;
  const isActive = () => phase !== 'idle';
  const clearInterruptedMomentum = (remainingTouches: number) => {
    if (remainingTouches > 0) return;
    if (phase === 'momentum' && phaseObservedByTouch) {
      phase = 'idle';
      phaseObservedByTouch = false;
    }
  };

  return {
    isActive,
    shouldBlockTouchDown(touchCount = 1) {
      // Match beginTouch(): a fresh single-pointer touch cannot belong to an already-observed
      // drag whose native end event was dropped, even if RNGH onTouchesDown arrives before RN onTouchStart.
      if (phase === 'dragging' && phaseObservedByTouch && touchCount <= 1) {
        return false;
      }
      return isActive();
    },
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
      clearInterruptedMomentum(remainingTouches);
    },
    cancelTouch(remainingTouches = 0) {
      // Do not clear hasObservedTouch or an active drag: native scroll interception cancels RN
      // touches right before onScrollBeginDrag, and a committed long press cancels RN touches
      // without ending any scroll state. Partial iOS cancellation preserves active momentum while
      // another finger remains down.
      clearInterruptedMomentum(remainingTouches);
    },
    beginDrag() {
      phase = 'dragging';
      phaseObservedByTouch = hasObservedTouch;
      hasObservedTouch = false;
      touchBlocked = true;
    },
    endDrag(hasVelocity = false) {
      if (phase === 'dragging') {
        // On Android, if an earlier postTouchRunnable is still pending when a rapid re-fling
        // releases, handlePostTouchScrolling() returns early without a second onMomentumScrollBegin.
        // Keep unclosedMomentum until native onMomentumScrollEnd arrives, even across a
        // zero-velocity drag stop.
        phase = unclosedMomentum && hasVelocity ? 'momentum' : 'idle';
        phaseObservedByTouch = false;
      }
    },
    beginMomentum() {
      phase = 'momentum';
      phaseObservedByTouch = false;
      hasObservedTouch = false;
      unclosedMomentum = true;
      touchBlocked = true;
    },
    endMomentum() {
      unclosedMomentum = false;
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
  'isActive' | 'isRecognitionBlocked' | 'shouldBlockTouchDown'
>;
