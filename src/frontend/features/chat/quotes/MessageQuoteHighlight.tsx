import { easing } from '@cherrystudio/ui/motion';
import Animated, { FadeOut, ReduceMotion } from 'react-native-reanimated';

import { useIsChatQuoteHighlighted } from './ChatQuoteContext';

const highlightExit = FadeOut.duration(400).easing(easing.settle).reduceMotion(ReduceMotion.System);

/**
 * Marks the message a quote opened. It appears with the scroll that lands on it and fades out,
 * bleeding into the row's gutter so the message itself does not move.
 */
export function MessageQuoteHighlight({ messageId }: { messageId: string }) {
  const isHighlighted = useIsChatQuoteHighlighted(messageId);
  if (!isHighlighted) return null;
  return (
    <Animated.View
      className="absolute -inset-2 rounded-2xl bg-secondary"
      exiting={highlightExit}
      pointerEvents="none"
    />
  );
}
