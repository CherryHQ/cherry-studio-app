import CheckIcon from '@cherrystudio/app-icons/icons/check';
import MicIcon from '@cherrystudio/app-icons/icons/mic';
import { Composer, Spinner } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { easing } from '@cherrystudio/ui/motion';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import Animated, {
  LayoutAnimationConfig,
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
} from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import {
  useComposerHasSendableContent,
  useComposerIsSubmitting,
} from '@/frontend/components/Composer';

import { slotEnter, slotExit } from './slotMotion';
import type { useDictation } from './useDictation';

type Dictation = ReturnType<typeof useDictation>;

/**
 * The composer's one primary slot, as in mainstream chat apps: voice input while there is
 * nothing to send, send once there is. Dictation keeps the slot until it ends, even as its text
 * fills the draft; a streaming reply keeps the send button, which stops it.
 */
export function ChatInputPrimaryAction({
  canDictate,
  dictation,
  occluded = false,
  send,
  streaming,
}: {
  canDictate: boolean;
  dictation: Dictation;
  occluded?: boolean;
  send: ReactNode;
  streaming: boolean;
}) {
  const hasSendableContent = useComposerHasSendableContent();
  const isSubmitting = useComposerIsSubmitting();
  const reducedMotion = useReducedMotion();
  const showsDictation =
    dictation.state !== 'idle' ||
    (canDictate && !streaming && !isSubmitting && !hasSendableContent);
  const motion = reducedMotion ? {} : { entering: slotEnter, exiting: slotExit };

  return (
    <LayoutAnimationConfig skipEntering>
      <View className="size-8">
        <Animated.View
          className="absolute inset-0"
          key={showsDictation ? 'dictation' : 'send'}
          {...motion}
        >
          {showsDictation ? <DictationButton {...dictation} occluded={occluded} /> : send}
        </Animated.View>
      </View>
    </LayoutAnimationConfig>
  );
}

// The send glyph's circle fills 938 of its 1024 units, so a 32pt icon draws a 29pt disc. Matching
// it keeps the slot one size whichever action holds it.
const DISC_SIZE = 29;
/** Listening rests a little smaller and speech grows it back; the editor clips anything larger. */
const QUIET_SCALE = 0.86;

function DictationButton({
  state,
  level,
  occluded = false,
  start,
  stop,
}: Dictation & { occluded?: boolean }) {
  const { t } = useTranslation();
  const isActive = state !== 'idle';
  const reducedMotion = useReducedMotion();
  const glyphColor = useResolveClassNames('text-background').color;

  // Motion: while listening, the disc breathes with the input level unless occluded behind the
  // full-screen voice overlay or reduced motion, where it stays static at scale 1.
  const discStyle = useAnimatedStyle(() => {
    if (occluded) {
      return { transform: [{ scale: 1 }] };
    }
    const target =
      state === 'listening' && !reducedMotion
        ? QUIET_SCALE + Math.min(1, level.get()) * (1 - QUIET_SCALE)
        : 1;
    return { transform: [{ scale: withTiming(target, { duration: 100, easing: easing.settle }) }] };
  });

  return (
    <Composer.Action
      accessibilityLabel={t(isActive ? 'voice.dictation.stop' : 'voice.dictation.start')}
      className="bg-transparent"
      disabled={state === 'starting' || state === 'finishing'}
      onPress={() => {
        if (isActive) {
          haptics.light();
          stop();
        } else {
          void start();
        }
      }}
      testID="chat-composer-dictation"
    >
      <Animated.View
        className="items-center justify-center rounded-full bg-foreground"
        style={[{ height: DISC_SIZE, width: DISC_SIZE }, discStyle]}
      >
        {!occluded && state === 'finishing' ? (
          <Spinner
            color={typeof glyphColor === 'string' ? glyphColor : undefined}
            size="sm"
            testID="chat-composer-dictation-transcribing"
          />
        ) : !occluded && isActive ? (
          <CheckIcon className="size-[17px] text-background" />
        ) : (
          <MicIcon className="size-[17px] text-background" />
        )}
      </Animated.View>
    </Composer.Action>
  );
}
