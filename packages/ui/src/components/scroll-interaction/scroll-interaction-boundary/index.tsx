import { useMemo, useState } from 'react';

import { createScrollInteraction } from '../scroll-interaction';
import type {
  ScrollInteractionBoundaryProps,
  ScrollInteractionHandlers,
} from '../scroll-interaction-boundary.types';
import { ScrollInteractionContext } from '../scroll-interaction-context';

/** One state owner per scroll surface; contains no menu or keyboard policy. */
export function ScrollInteractionBoundary({
  children,
  onMomentumScrollBegin,
  onMomentumScrollEnd,
  onScrollBeginDrag,
  onScrollEndDrag,
  onTouchCancel,
  onTouchEnd,
  onTouchStart,
}: ScrollInteractionBoundaryProps) {
  const [interaction] = useState(createScrollInteraction);

  const handlers = useMemo<ScrollInteractionHandlers>(
    () => ({
      onMomentumScrollBegin: (event) => {
        interaction.beginMomentum();
        onMomentumScrollBegin?.(event);
      },
      onMomentumScrollEnd: (event) => {
        interaction.endMomentum();
        onMomentumScrollEnd?.(event);
      },
      onScrollBeginDrag: (event) => {
        interaction.beginDrag();
        onScrollBeginDrag?.(event);
      },
      onScrollEndDrag: (event) => {
        const velocity = event.nativeEvent?.velocity;
        const hasVelocity = Boolean(velocity && (velocity.x !== 0 || velocity.y !== 0));
        interaction.endDrag(hasVelocity);
        onScrollEndDrag?.(event);
      },
      onTouchStart: (event) => {
        interaction.beginTouch(event.nativeEvent?.touches?.length);
        onTouchStart?.(event);
      },
      // A committed native long press can cancel RN touches. Only scrolling blocks
      // recognition, and that decision survives both callbacks until the next start.
      // Ending or cancelling a touch that interrupted momentum still clears stale
      // momentum when Android cancels post-touch scrolling without an end event.
      onTouchCancel: (event) => {
        interaction.cancelTouch(event.nativeEvent?.touches?.length);
        onTouchCancel?.(event);
      },
      onTouchEnd: (event) => {
        interaction.endTouch(event.nativeEvent?.touches?.length);
        onTouchEnd?.(event);
      },
    }),
    [
      interaction,
      onMomentumScrollBegin,
      onMomentumScrollEnd,
      onScrollBeginDrag,
      onScrollEndDrag,
      onTouchCancel,
      onTouchEnd,
      onTouchStart,
    ],
  );

  return (
    <ScrollInteractionContext value={interaction}>{children(handlers)}</ScrollInteractionContext>
  );
}
