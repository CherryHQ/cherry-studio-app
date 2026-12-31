import { BackgroundPressExclusion } from '@ui/components/background-press';
import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import { easing } from '@ui/motion/tokens';
import { Pressable } from 'react-native';
import Animated, { FadeOut, ReduceMotion } from 'react-native-reanimated';

const highlightExit = FadeOut.duration(400).easing(easing.settle).reduceMotion(ReduceMotion.System);

/**
 * Marks the message a quote opened. It appears with the scroll that lands on it and fades out,
 * bleeding into the row's gutter so the message itself does not move.
 */
function Highlight() {
  return (
    <Animated.View
      className="absolute -inset-2 rounded-2xl bg-secondary"
      exiting={highlightExit}
      pointerEvents="none"
    />
  );
}

function Quote({
  text,
  hint,
  isOpening,
  onPress,
}: {
  text: string;
  hint?: string;
  isOpening: boolean;
  onPress?: () => void;
}) {
  return (
    <BackgroundPressExclusion>
      <ContentStack size="compress">
        <Pressable
          accessibilityHint={onPress ? hint : undefined}
          accessibilityLabel={text}
          accessibilityRole={onPress ? 'button' : 'text'}
          accessibilityState={{ busy: isOpening }}
          disabled={!onPress || isOpening}
          onPress={onPress}
          className="min-w-0 rounded-lg bg-secondary px-2.5 py-1.5 active:opacity-70"
        >
          <Typography.Caption numberOfLines={2}>{text}</Typography.Caption>
        </Pressable>
      </ContentStack>
    </BackgroundPressExclusion>
  );
}

export const MessageQuote = Object.assign(Quote, { Highlight });
