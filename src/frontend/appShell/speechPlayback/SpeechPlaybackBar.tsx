import { PlaybackBar } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import {
  formatSpeechPlaybackRate,
  SPEECH_PLAYBACK_RATES,
  type SpeechPhase,
  type SpeechPlaybackRate,
  type SpeechProgress,
} from '@/shared/contracts/voice';

export type SpeechPlaybackBarProps = {
  title: string;
  subtitle?: string;
  phase: SpeechPhase;
  progress?: SpeechProgress;
  playbackRate: SpeechPlaybackRate;
  canReturnToSource: boolean;
  onReturnToSource?: () => void;
  onTogglePause: () => void;
  onSelectPlaybackRate: (rate: SpeechPlaybackRate) => void;
  onStop: () => void;
};

export function SpeechPlaybackBar({
  title,
  subtitle,
  phase,
  progress,
  playbackRate,
  canReturnToSource,
  onReturnToSource,
  onTogglePause,
  onSelectPlaybackRate,
  onStop,
}: SpeechPlaybackBarProps) {
  const { i18n, t } = useTranslation();
  const rateLabel = t('voice.speech.playbackRate', {
    rate: t('voice.speech.playbackRateValue', {
      rate: new Intl.NumberFormat(i18n.resolvedLanguage).format(playbackRate),
    }),
  });

  const isPreparing = phase === 'preparing';
  const isPaused = phase === 'paused';

  const phaseLabel = t(
    isPreparing
      ? 'voice.speech.preparing'
      : isPaused
        ? 'voice.speech.paused'
        : 'voice.speech.playing',
  );
  const statusLine = subtitle && subtitle !== title ? `${phaseLabel} · ${subtitle}` : phaseLabel;
  // Only the final completed chunk confirms that playback has finished.
  const progressPercent =
    progress && progress.totalChunks > 1
      ? progress.completedChunks >= progress.totalChunks
        ? 100
        : Math.min(
            99,
            Math.max(0, Math.round((progress.completedChunks / progress.totalChunks) * 100)),
          )
      : undefined;

  return (
    <PlaybackBar
      title={title}
      phase={phase}
      statusLine={statusLine}
      progressPercent={progressPercent}
      returnToSource={
        canReturnToSource
          ? {
              label: t('voice.speech.returnToConversation'),
              onPress: onReturnToSource,
            }
          : undefined
      }
      rate={{
        label: rateLabel,
        value: formatSpeechPlaybackRate(playbackRate),
        items: SPEECH_PLAYBACK_RATES.map((rate) => ({
          id: String(rate),
          label: formatSpeechPlaybackRate(rate),
          checked: rate === playbackRate,
          onPress: () => onSelectPlaybackRate(rate),
        })),
      }}
      toggle={{
        label: t(isPaused ? 'voice.speech.resume' : 'voice.speech.pause'),
        onPress: onTogglePause,
      }}
      stop={{ label: t('voice.speech.stop'), onPress: onStop }}
      testIDs={{
        bar: 'speech-playback-bar',
        progress: 'speech-playback-progress',
        spinner: 'speech-playback-spinner',
        waveform: `speech-waveform-${phase}`,
        return: 'speech-playback-return',
        toggle: 'speech-playback-toggle-pause',
        rate: 'speech-playback-rate',
        stop: 'speech-playback-stop',
      }}
    />
  );
}
