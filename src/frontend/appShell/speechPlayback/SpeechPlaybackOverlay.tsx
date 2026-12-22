import { PlaybackBar, useToast } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { usePathname, useRouter } from 'expo-router';
import { useCallback, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import type { ConversationRef } from '@/frontend/appShell/conversation';
import { conversationHref, useConversationTarget } from '@/frontend/appShell/navigation/chat';
import { useBackendModule, usePreference } from '@/frontend/data';
import { SPEECH_PLAYBACK_RATE_PREFERENCE, type SpeechSourceRef } from '@/shared/contracts/voice';

import { SpeechPlaybackBar } from './SpeechPlaybackBar';

const LOCAL_SOURCE = { kind: 'local' } as const;
function toConversationRef(source: SpeechSourceRef | undefined): ConversationRef | undefined {
  if (!source) return undefined;
  return source.kind === 'desktop'
    ? {
        source: { kind: 'desktop', connectionId: source.connectionId },
        sessionId: source.sessionId,
      }
    : { source: { kind: 'local' }, sessionId: source.sessionId };
}

type VoiceModule = ReturnType<typeof useBackendModule<'voice'>>;
type SpeakingVoiceActivity = Extract<ReturnType<VoiceModule['getActivity']>, { kind: 'speaking' }>;

/** App-wide floating control capsule shown inside the active content column during read-aloud. */
export function SpeechPlaybackOverlay() {
  const voice = useBackendModule('voice');
  const activity = useSyncExternalStore(
    voice.subscribeActivity,
    voice.getActivity,
    voice.getActivity,
  );
  if (activity.kind !== 'speaking' || activity.preview) {
    return null;
  }
  return <ActiveSpeechPlaybackOverlay activity={activity} voice={voice} />;
}

function ActiveSpeechPlaybackOverlay({
  activity,
  voice,
}: {
  activity: SpeakingVoiceActivity;
  voice: VoiceModule;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [playbackRate, setPlaybackRate] = usePreference(SPEECH_PLAYBACK_RATE_PREFERENCE);
  const pathname = usePathname();
  const router = useRouter();

  const metadata = activity.metadata;
  const conversationRef = toConversationRef(metadata?.source);
  const target = useConversationTarget(conversationRef?.source ?? LOCAL_SOURCE);

  const handleReturnToSource = useCallback(() => {
    if (!conversationRef) return;
    haptics.selection();
    const href = conversationHref(conversationRef);
    // Reuse the content scene under Settings instead of pushing a second chat onto the stack.
    if (pathname === '/settings' || pathname.startsWith('/settings/')) {
      router.dismissTo(href);
      return;
    }
    router.navigate(href);
  }, [conversationRef, pathname, router]);

  const handleTogglePause = useCallback(() => {
    voice.togglePauseSpeaking();
  }, [voice]);

  const handleStop = useCallback(() => {
    voice.stopSpeaking();
  }, [voice]);

  const isOnSourceConversation = Boolean(
    conversationRef && target.sessionId === conversationRef.sessionId,
  );
  const canReturnToSource = Boolean(conversationRef && !isOnSourceConversation);
  const title = metadata?.title?.trim() || t('settings.voice.speech.title');
  const subtitle = metadata?.subtitle?.trim() || undefined;

  return (
    <PlaybackBar.Overlay testID="speech-playback-overlay">
      <SpeechPlaybackBar
        canReturnToSource={canReturnToSource}
        onReturnToSource={handleReturnToSource}
        onSelectPlaybackRate={(rate) => {
          void setPlaybackRate(rate, { optimistic: false }).catch(() => {
            toast.show({ label: t('settings.voice.saveFailed'), variant: 'danger' });
          });
        }}
        onStop={handleStop}
        onTogglePause={handleTogglePause}
        phase={activity.phase}
        playbackRate={playbackRate}
        progress={activity.progress}
        subtitle={subtitle}
        title={title}
      />
    </PlaybackBar.Overlay>
  );
}
