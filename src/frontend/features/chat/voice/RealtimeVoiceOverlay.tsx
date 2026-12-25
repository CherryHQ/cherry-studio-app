import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import { RealtimeVoice, Typography, useToast } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { usePathname, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { conversationHref, useConversationTarget } from '@/frontend/appShell/navigation/chat';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { useBackendModule } from '@/frontend/data';
import { useAgentApiById, useAgentSession } from '@/frontend/hooks/agent';
import {
  useRealtimeAudioLevel,
  useRealtimeCallEffects,
  useRealtimeDurationLabel,
} from '@/frontend/hooks/useRealtimeVoiceEffects';
import { voiceErrorCodeLabelKey, voiceErrorLabelKey } from '@/frontend/utils/voiceErrorLabel';
import type {
  RealtimeAudioRoute,
  RealtimeVoiceCall,
  RealtimeVoiceModule,
  RealtimeVoicePhase,
  RealtimeVoiceWork,
} from '@/shared/contracts/voice';

import { useRealtimeCall } from './useRealtimeCall';

const LOCAL_SOURCE = { kind: 'local' } as const;

const PHASE_LABEL = {
  connecting: 'voice.realtime.phase.connecting',
  reconnecting: 'voice.realtime.phase.reconnecting',
  interrupted: 'voice.realtime.phase.interrupted',
  listening: 'voice.dictation.listening',
  thinking: 'voice.realtime.phase.thinking',
  speaking: 'voice.realtime.phase.speaking',
  ending: 'voice.realtime.phase.ending',
} as const;

const WORK_LABEL = {
  queued: 'voice.realtime.work.queued',
  running: 'voice.realtime.work.running',
  'awaiting-approval': 'voice.realtime.work.awaiting',
  'awaiting-input': 'voice.realtime.work.awaiting',
  cancelling: 'voice.realtime.work.cancelling',
  completed: 'voice.realtime.work.completed',
  failed: 'voice.realtime.work.failed',
  cancelled: 'voice.realtime.work.cancelled',
  interrupted: 'voice.realtime.work.interrupted',
} as const;

function selectCall(call: RealtimeVoiceCall | null) {
  return call;
}

function toAvatarState(phase: RealtimeVoicePhase, muted: boolean): CherryIpState {
  if (muted) return 'paused';
  switch (phase) {
    case 'connecting':
    case 'reconnecting':
    case 'thinking':
      return 'thinking';
    case 'speaking':
      return 'running';
    case 'listening':
    case 'interrupted':
    case 'ending':
    case 'closed':
      return 'idle';
  }
}

function isWorkRunning(work: RealtimeVoiceWork) {
  return (
    work.status === 'queued' ||
    work.status === 'running' ||
    work.status === 'awaiting-approval' ||
    work.status === 'awaiting-input'
  );
}

/**
 * Isolated leaf subscriber rendering rolling two-turn fade captions when enabled,
 * or collapsing cleanly when captions are turned off so the toggle has immediate visual effect.
 */
function RealtimeVoiceSubtitle({
  agentName,
  captionsEnabled,
  realtime,
}: {
  agentName: string;
  captionsEnabled: boolean;
  realtime: RealtimeVoiceModule;
}) {
  const { t } = useTranslation();
  const call = useRealtimeCall(realtime, selectCall);
  if (!call || call.phase === 'closed') return null;

  if (!captionsEnabled) {
    return call.muted ? (
      <Typography.Compact align="center" testID="realtime-voice-hint" tone="muted">
        {t('voice.realtime.hint.muted')}
      </Typography.Compact>
    ) : null;
  }

  const turns = call.transcript.filter((turn) => turn.text.trim().length > 0);
  const latest = turns.at(-1);
  const previous = turns.length > 1 ? turns.at(-2) : undefined;

  if (latest) {
    const speakerOf = (role: 'user' | 'assistant') =>
      role === 'user' ? t('voice.realtime.you') : agentName;
    return (
      <ContentStack align="center" gap="snug">
        {previous ? (
          <Typography.Caption align="center" numberOfLines={1} tone="subtle">
            {`${speakerOf(previous.role)}：${previous.text.trim()}`}
          </Typography.Caption>
        ) : null}
        <ContentStack align="center" gap="tight">
          <Typography.Caption tone="muted">{speakerOf(latest.role)}</Typography.Caption>
          <Typography.Body
            align="center"
            emphasis="medium"
            numberOfLines={3}
            testID="realtime-voice-subtitle"
          >
            {latest.text.trim()}
          </Typography.Body>
        </ContentStack>
      </ContentStack>
    );
  }

  const hintKey = call.muted
    ? 'voice.realtime.hint.muted'
    : call.phase === 'thinking'
      ? 'voice.realtime.phase.thinking'
      : call.phase === 'speaking'
        ? 'voice.realtime.hint.tapToInterrupt'
        : call.startedAt !== null
          ? 'voice.realtime.hint.listening'
          : 'voice.realtime.phase.connecting';

  return (
    <Typography.Compact align="center" testID="realtime-voice-hint" tone="muted">
      {t(hintKey)}
    </Typography.Compact>
  );
}

function ActiveRealtimeVoiceCall({
  call,
  realtime,
}: {
  call: RealtimeVoiceCall;
  realtime: RealtimeVoiceModule;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const pathname = usePathname();
  const router = useRouter();
  const level = useRealtimeAudioLevel(realtime);
  const [captionsEnabled, setCaptionsEnabled] = useState(true);

  const { data: session } = useAgentSession(call.sessionId);
  const { agent } = useAgentApiById(session?.agentId);
  const target = useConversationTarget(LOCAL_SOURCE);

  const ready = call.startedAt !== null && call.phase !== 'ending' && call.phase !== 'closed';
  const durationLabel = useRealtimeDurationLabel(call.startedAt, ready);

  const navigateToCallSession = useCallback(() => {
    if (target.sessionId === call.sessionId) return;
    const href = conversationHref({ source: LOCAL_SOURCE, sessionId: call.sessionId });
    if (pathname === '/settings' || pathname.startsWith('/settings/')) {
      router.dismissTo(href);
      return;
    }
    router.navigate(href);
  }, [call.sessionId, pathname, router, target.sessionId]);

  const handleMinimize = useCallback(() => {
    realtime.setMinimized(true);
  }, [realtime]);

  const handleExpand = useCallback(() => {
    navigateToCallSession();
    realtime.setMinimized(false);
  }, [navigateToCallSession, realtime]);

  const handleInspectWork = useCallback(() => {
    realtime.setMinimized(true);
    navigateToCallSession();
  }, [navigateToCallSession, realtime]);

  const agentName = agent?.name?.trim() || t('voice.realtime.transcript');
  const phaseLabel =
    call.phase === 'closed'
      ? ''
      : call.muted && call.phase === 'listening'
        ? t('voice.realtime.hint.muted')
        : t(PHASE_LABEL[call.phase]);

  const handleToggleRoute = () => {
    const nextRoute: RealtimeAudioRoute = call.route === 'speaker' ? 'earpiece' : 'speaker';
    void realtime.setRoute(nextRoute);
  };

  if (call.minimized && call.phase !== 'closed') {
    const statusLine = [phaseLabel, durationLabel].filter(Boolean).join(' · ');
    return (
      <RealtimeVoice.FloatingPill
        labels={{
          expand: t('voice.realtime.expand'),
          mute: t('voice.realtime.mute'),
          unmute: t('voice.realtime.unmute'),
          end: t('voice.realtime.end'),
        }}
        muted={call.muted}
        onEnd={() => void realtime.end()}
        onExpand={handleExpand}
        onToggleMute={() => void realtime.setMuted(!call.muted)}
        phase={call.phase}
        ready={ready}
        statusLine={statusLine}
        title={agentName}
      />
    );
  }

  return (
    <RealtimeVoice.CallOverlay
      agentName={agentName}
      avatar={
        <AgentAvatar
          avatar={agent?.avatar}
          cherryState={toAvatarState(call.phase, call.muted)}
          name={agentName}
          testID="realtime-voice-avatar"
          uri={agent?.avatarUri}
          variant="detail"
        />
      }
      captionsEnabled={captionsEnabled}
      durationLabel={durationLabel}
      errorMessage={call.error ? t(voiceErrorCodeLabelKey(call.error)) : undefined}
      labels={{
        minimize: t('voice.realtime.minimize'),
        captions: t('voice.realtime.captions'),
        captionsOn: t('voice.realtime.captionsOn'),
        captionsOff: t('voice.realtime.captionsOff'),
        mute: t('voice.realtime.mute'),
        muted: t('voice.realtime.muted'),
        unmute: t('voice.realtime.unmute'),
        speaker: t('settings.voice.realtime.speaker'),
        earpiece: t('settings.voice.realtime.earpiece'),
        end: t('voice.realtime.end'),
        endShort: t('voice.realtime.endShort'),
        interrupt: t('voice.realtime.interrupt'),
        close: t('common.close'),
        retry: t('common.retry'),
      }}
      muted={call.muted}
      onDismiss={() => realtime.dismiss()}
      onEnd={() => void realtime.end()}
      onInterrupt={() => void realtime.interrupt()}
      onMinimize={handleMinimize}
      onRetry={() =>
        void realtime.reconnect().catch((error: unknown) => {
          toast.show({ label: t(voiceErrorLabelKey(error)), variant: 'danger' });
        })
      }
      onToggleCaptions={() => setCaptionsEnabled((current) => !current)}
      onToggleMute={() => void realtime.setMuted(!call.muted)}
      onToggleRoute={handleToggleRoute}
      phase={call.phase}
      phaseLabel={phaseLabel}
      rawLevel={level}
      ready={ready}
      route={call.route}
      subtitle={
        <RealtimeVoiceSubtitle
          agentName={agentName}
          captionsEnabled={captionsEnabled}
          realtime={realtime}
        />
      }
      work={
        call.work
          ? {
              label: t(WORK_LABEL[call.work.status]),
              running: isWorkRunning(call.work),
              onInspect: handleInspectWork,
              stopLabel: t('voice.realtime.work.stop'),
              onStop: () =>
                void realtime.stopWork().catch(() => {
                  toast.show({
                    label: t('voice.realtime.work.stopFailed'),
                    variant: 'danger',
                  });
                }),
            }
          : undefined
      }
    />
  );
}

/** App-wide single-instance Realtime Voice overlay (perimeter glacier-mint edge glow + floating minimized pill). */
export function RealtimeVoiceOverlay() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const pathname = usePathname();
  const router = useRouter();
  const { realtime } = useBackendModule('voice');
  const call = useRealtimeCall(realtime, selectCall);
  const target = useConversationTarget(LOCAL_SOURCE);

  useRealtimeCallEffects({
    call,
    onPersistFailed: () => {
      toast.show({ label: t('voice.realtime.persistFailed'), variant: 'danger' });
    },
    onNeedsUserAction: () => {
      realtime.setMinimized(true);
      if (call && target.sessionId !== call.sessionId) {
        const href = conversationHref({ source: LOCAL_SOURCE, sessionId: call.sessionId });
        if (pathname === '/settings' || pathname.startsWith('/settings/')) {
          router.dismissTo(href);
        } else {
          router.navigate(href);
        }
      }
    },
  });

  if (!call || (call.phase === 'closed' && !call.error)) {
    return null;
  }

  return <ActiveRealtimeVoiceCall call={call} key={call.id} realtime={realtime} />;
}
