import { Typography, ActivityDot } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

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
    <View
      accessibilityLiveRegion="polite"
      className="min-w-0 shrink flex-row items-center gap-2"
      pointerEvents="none"
      testID="chat-composer-dictation-status"
    >
      {listening ? <ActivityDot.Recording /> : null}
      <Typography.Body tone="muted" numberOfLines={1}>
        {t(listening ? 'voice.dictation.listening' : 'voice.dictation.transcribing')}
      </Typography.Body>
      {listening ? (
        <Typography.Body format="numeric" tone="subtle">
          {formatElapsed(elapsedMs)}
        </Typography.Body>
      ) : null}
    </View>
  );
}
