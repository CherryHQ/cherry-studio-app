import { Typography, VoiceVisualizer } from '@cherrystudio/ui/components';
import { useRef } from 'react';
import type { SharedValue } from 'react-native-reanimated';

import {
  useComposerDraftSelector,
  useComposerPresentationActions,
} from '@/frontend/components/Composer';
import type { DictationState } from '@/frontend/components/Composer/dictation';
import { useI18n } from '@/frontend/i18n';

import { DictationStatus } from '../DictationStatus';

function selectDraft(draft: string) {
  return draft;
}

/** Isolated leaf subscriber so live speech captions never re-render `VoiceVisualizer` or buttons. */
function DictationTranscript() {
  const transcript = useComposerDraftSelector(selectDraft);
  if (transcript.length === 0) return null;

  return (
    <Typography.SectionTitle
      align="center"
      emphasis="medium"
      numberOfLines={6}
      testID="chat-voice-transcript"
    >
      {transcript}
    </Typography.SectionTitle>
  );
}

/**
 * Full-screen standalone voice dictation overlay. Connects chat dictation state and streaming
 * draft transcript to `@cherrystudio/ui`'s `VoiceVisualizer.Overlay`.
 */
export function DictationVoiceOverlay({
  level,
  onCancel,
  onStop,
  state,
}: {
  level: SharedValue<number>;
  onCancel: () => void;
  onStop: () => void;
  state: Exclude<DictationState, 'idle'>;
}) {
  const { t } = useI18n();
  const { dismissInput } = useComposerPresentationActions();
  const hasDismissedRef = useRef(false);

  const handleModalShow = () => {
    if (hasDismissedRef.current) return;
    hasDismissedRef.current = true;
    dismissInput();
  };

  return (
    <VoiceVisualizer.Overlay
      cancelLabel={t('voice.dictation.cancel')}
      finishLabel={t('voice.dictation.stop')}
      onCancel={onCancel}
      onFinish={onStop}
      onShow={handleModalShow}
      phase={state}
      rawLevel={level}
      status={
        state === 'listening' || state === 'finishing' ? <DictationStatus state={state} /> : null
      }
      transcript={<DictationTranscript />}
    />
  );
}
