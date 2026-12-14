import CheckIcon from '@cherrystudio/app-icons/icons/check';
import MicIcon from '@cherrystudio/app-icons/icons/mic';
import { Composer, MorphSlot, Spinner } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { duration, easing } from '@cherrystudio/ui/motion';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import Animated, { ReduceMotion, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import {
  useComposerHasSendableContent,
  useComposerIsSubmitting,
} from '@/frontend/components/Composer';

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
  send,
  streaming,
}: {
  canDictate: boolean;
  dictation: Dictation;
  send: ReactNode;
  streaming: boolean;
}) {
  const hasSendableContent = useComposerHasSendableContent();
  const isSubmitting = useComposerIsSubmitting();
  const showsDictation =
    dictation.state !== 'idle' ||
    (canDictate && !streaming && !isSubmitting && !hasSendableContent);

  return (
    <MorphSlot className="size-8" slotKey={showsDictation ? 'dictation' : 'send'}>
      {showsDictation ? <DictationButton {...dictation} /> : send}
    </MorphSlot>
  );
}

// The send glyph's circle fills 938 of its 1024 units, so a 32pt icon draws a 29pt disc. Matching
// it keeps the slot one size whichever action holds it.
const DISC_SIZE = 29;
/** Listening rests a little smaller and speech grows it back; the editor clips anything larger. */
const QUIET_SCALE = 0.86;

function DictationButton({ state, level, start, stop }: Dictation) {
  const { t } = useTranslation();
  const isActive = state !== 'idle';
  const reducedMotion = useLiveReducedMotion();
  const glyphColor = useResolveClassNames('text-background').color;

  // Motion: while listening, the disc breathes with the input level so speaking is visibly heard.
  // It follows each level sample and settles to full size when dictation ends; with reduced motion
  // it stays still and the finish glyph alone marks listening.
  const discStyle = useAnimatedStyle(() => {
    const target =
      state === 'listening' && !reducedMotion
        ? QUIET_SCALE + Math.min(1, level.get()) * (1 - QUIET_SCALE)
        : 1;
    const scale = reducedMotion
      ? 1
      : withTiming(target, {
          duration: duration.fast / 2,
          easing: easing.settle,
          reduceMotion: ReduceMotion.Never,
        });
    return { transform: [{ scale }] };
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
        {state === 'finishing' ? (
          <Spinner
            color={typeof glyphColor === 'string' ? glyphColor : undefined}
            size="sm"
            testID="chat-composer-dictation-transcribing"
          />
        ) : isActive ? (
          <CheckIcon className="size-[17px] text-background" />
        ) : (
          <MicIcon className="size-[17px] text-background" />
        )}
      </Animated.View>
    </Composer.Action>
  );
}
