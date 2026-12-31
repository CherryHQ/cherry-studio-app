import { RecordingControl } from '@cherrystudio/ui/components';

import type { DictationState } from '@/frontend/components/Composer/dictation';
import { useElapsedTime } from '@/frontend/hooks/useElapsedTime';
import { useI18n } from '@/frontend/i18n';

/** Minutes and seconds of capture, as recording apps show it. */
export function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function DictationStatus({
  state,
}: {
  state: Extract<DictationState, 'listening' | 'finishing'>;
}) {
  const { t } = useI18n();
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
