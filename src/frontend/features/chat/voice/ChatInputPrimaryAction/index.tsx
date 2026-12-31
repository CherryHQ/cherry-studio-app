import { RecordingControl } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';

import {
  useComposerHasSendableContent,
  useComposerIsSubmitting,
} from '@/frontend/components/Composer';
import type { useDictation } from '@/frontend/components/Composer/dictation';
import { useI18n } from '@/frontend/i18n';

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
  const { t } = useI18n();
  const hasSendableContent = useComposerHasSendableContent();
  const isSubmitting = useComposerIsSubmitting();
  const showsDictation =
    dictation.state !== 'idle' ||
    (canDictate && !streaming && !isSubmitting && !hasSendableContent);

  return (
    <RecordingControl.Primary slotKey={showsDictation ? 'dictation' : 'send'}>
      {showsDictation ? (
        <RecordingControl
          label={t(dictation.state === 'idle' ? 'voice.dictation.start' : 'voice.dictation.stop')}
          state={dictation.state}
          level={dictation.level}
          occluded={occluded}
          onStart={dictation.start}
          onStop={dictation.stop}
          testID="chat-composer-dictation"
          busyTestID="chat-composer-dictation-transcribing"
        />
      ) : (
        send
      )}
    </RecordingControl.Primary>
  );
}
