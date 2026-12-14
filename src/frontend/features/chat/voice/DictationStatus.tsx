import { RecordingControl } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { useElapsedTime } from '@/frontend/hooks/useElapsedTime';

import type { DictationState } from './useDictation';

/** Minutes and seconds of capture, as recording apps show it. */
export function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * Stands in for the placeholder while dictation has no text in the draft: recording with its
 * duration, then transcription. It mounts when capture starts, so the clock starts there.
 */
export function DictationStatus({
  state,
}: {
  state: Extract<DictationState, 'listening' | 'finishing'>;
}) {
  const { t } = useTranslation();
  const listening = state === 'listening';
  const elapsedMs = useElapsedTime(listening);

  return (
    <RecordingControl.Status
      label={t(listening ? 'voice.dictation.listening' : 'voice.dictation.transcribing')}
      elapsed={listening ? formatElapsed(elapsedMs) : undefined}
      testID="chat-composer-dictation-status"
    />
  );
}
