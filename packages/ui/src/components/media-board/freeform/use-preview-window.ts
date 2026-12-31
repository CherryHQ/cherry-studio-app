import { useState } from 'react';
import { useAnimatedReaction } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { type BoardSize, CARD_WIDTH, type MediaPoint } from '../freeform-geometry';
import type { BoardCamera } from './board-links';

type Window = { left: number; right: number; top: number; bottom: number };

/** Mount media near the viewport. Panning within a card-width tile stays on the UI thread. */
export function usePreviewWindow(
  { scale, translateX, translateY }: BoardCamera,
  { width, height }: BoardSize,
  cardHeight: number,
) {
  const [bounds, setBounds] = useState<Window>();
  useAnimatedReaction(
    () => {
      const zoom = scale.get();
      if (!width || !height || zoom <= 0) return undefined;
      const x = -translateX.get() / zoom;
      const y = -translateY.get() / zoom;
      return {
        left: Math.floor(x / CARD_WIDTH) * CARD_WIDTH - CARD_WIDTH,
        right: Math.ceil((x + width / zoom) / CARD_WIDTH) * CARD_WIDTH + CARD_WIDTH,
        top: Math.floor(y / cardHeight) * cardHeight - cardHeight,
        bottom: Math.ceil((y + height / zoom) / cardHeight) * cardHeight + cardHeight,
      };
    },
    (next, previous) => {
      if (
        next &&
        (next.left !== previous?.left ||
          next.right !== previous?.right ||
          next.top !== previous?.top ||
          next.bottom !== previous?.bottom)
      )
        scheduleOnRN(setBounds, next);
    },
  );
  return ({ x, y }: MediaPoint) =>
    bounds !== undefined &&
    x >= bounds.left &&
    x <= bounds.right &&
    y >= bounds.top &&
    y <= bounds.bottom;
}
