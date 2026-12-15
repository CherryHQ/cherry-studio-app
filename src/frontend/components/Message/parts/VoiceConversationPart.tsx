import { RealtimeVoice, useToast } from '@cherrystudio/ui/components';
import * as Clipboard from 'expo-clipboard';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import type { CherryMessagePart } from '@/shared/data/types/message';

type VoiceConversationMessagePart = Extract<CherryMessagePart, { type: 'data-voice-conversation' }>;

function formatCallDuration(durationMs?: number): string | undefined {
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) {
    return undefined;
  }
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds}s`;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

export function VoiceConversationPart({ part }: { part: VoiceConversationMessagePart }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { turns, durationMs, modelName } = part.data;

  const duration = formatCallDuration(durationMs);
  const metadata = [duration, modelName].filter(Boolean).join(' · ') || undefined;
  const preview = turns.find((turn) => turn.role === 'assistant')?.text ?? turns[0]?.text ?? '';

  const handleCopy = useCallback(
    (text: string) => {
      void Clipboard.setStringAsync(text).catch(() => {
        toast.show({ label: t('chat.messageActions.copyFailed'), variant: 'danger' });
      });
    },
    [t, toast],
  );

  return (
    <RealtimeVoice.TranscriptCard
      labels={{
        open: t('voice.realtime.transcript.open'),
        sheetTitle: t('voice.realtime.transcript'),
        userSpeaker: t('voice.realtime.you'),
        assistantSpeaker: t('voice.realtime.assistant'),
        interrupted: t('voice.realtime.phase.interrupted'),
        copy: t('common.copy'),
        copied: t('chat.messageActions.copied'),
      }}
      metadata={metadata}
      onCopy={handleCopy}
      preview={preview}
      title={t('voice.realtime.transcript')}
      turns={turns}
    />
  );
}
