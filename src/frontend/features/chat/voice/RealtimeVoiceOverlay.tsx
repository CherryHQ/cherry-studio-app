import {
  BottomSheet,
  Button,
  Input,
  OptionPickerBottomSheet,
  RealtimeVoice,
  Section,
  Typography,
  useToast,
  type VoiceVisualPhase,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { getRealtimeCapabilities } from '@cherrystudio/voice-runtime/catalog';
import { usePathname, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { conversationHref, useConversationTarget } from '@/frontend/appShell/navigation/chat';
import { useBackendModule, useMultiplePreferences } from '@/frontend/data';
import { useAgentApiById, useAgentSession } from '@/frontend/hooks/agent';
import {
  useRealtimeAudioLevel,
  useRealtimeCallEffects,
  useRealtimeDurationLabel,
} from '@/frontend/hooks/useRealtimeVoiceEffects';
import { voiceErrorCodeLabelKey, voiceErrorLabelKey } from '@/frontend/utils/voiceErrorLabel';
import type {
  RealtimeAudioRoute,
  RealtimeNoiseReduction,
  RealtimeVadEagerness,
  RealtimeVoiceCall,
  RealtimeVoiceModule,
  RealtimeVoicePhase,
  RealtimeVoiceWork,
} from '@/shared/contracts/voice';
import { APP_LANGUAGES } from '@/shared/utils/languages';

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

const IN_CALL_PREFERENCES = {
  language: 'feature.voice.realtime_language',
  vad: 'feature.voice.realtime_vad_eagerness',
  noiseReduction: 'feature.voice.realtime_noise_reduction',
} as const;

const CALL_LANGUAGES = [...new Set(APP_LANGUAGES.map(({ value }) => value.split('-')[0] ?? value))];

function selectCall(call: RealtimeVoiceCall | null) {
  return call;
}

function toVisualPhase(phase: RealtimeVoicePhase): VoiceVisualPhase {
  switch (phase) {
    case 'connecting':
    case 'reconnecting':
      return 'starting';
    case 'listening':
    case 'speaking':
    case 'interrupted':
      return 'listening';
    case 'thinking':
    case 'ending':
      return 'finishing';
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

/** Isolated leaf subscriber so rapid streaming captions never re-render the visualizer. */
function RealtimeVoiceSubtitle({ realtime }: { realtime: RealtimeVoiceModule }) {
  const { t } = useTranslation();
  const call = useRealtimeCall(realtime, selectCall);
  if (!call || call.phase === 'closed') return null;

  const latest = call.transcript.at(-1);
  if (latest?.text.trim()) {
    return (
      <ContentStack align="center" gap="tight">
        <Typography.Caption tone="subtle">
          {t(latest.role === 'user' ? 'voice.realtime.you' : 'voice.realtime.assistant')}
        </Typography.Caption>
        <Typography.SectionTitle
          align="center"
          emphasis="medium"
          numberOfLines={4}
          testID="realtime-voice-subtitle"
        >
          {latest.text}
        </Typography.SectionTitle>
      </ContentStack>
    );
  }

  const hintKey = call.muted
    ? 'voice.realtime.hint.muted'
    : call.phase === 'speaking' || call.phase === 'thinking'
      ? 'voice.realtime.hint.tapToInterrupt'
      : call.startedAt !== null
        ? 'voice.realtime.hint.listening'
        : undefined;

  if (!hintKey) return null;
  return (
    <Typography.Body align="center" testID="realtime-voice-hint" tone="muted">
      {t(hintKey)}
    </Typography.Body>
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [subPicker, setSubPicker] = useState<'language' | 'vad' | 'noise' | null>(null);
  const [manualPrompt, setManualPrompt] = useState('');
  const [sendingPrompt, setSendingPrompt] = useState(false);
  const [preferences, savePreferences] = useMultiplePreferences(IN_CALL_PREFERENCES);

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
    setSettingsOpen(false);
    realtime.setMinimized(true);
  }, [realtime]);

  const handleExpand = useCallback(() => {
    navigateToCallSession();
    realtime.setMinimized(false);
  }, [navigateToCallSession, realtime]);

  const handleInspectWork = useCallback(() => {
    setSettingsOpen(false);
    realtime.setMinimized(true);
    navigateToCallSession();
  }, [navigateToCallSession, realtime]);

  const handleSendWork = useCallback(async () => {
    const trimmed = manualPrompt.trim();
    if (!trimmed || sendingPrompt) return;
    setSendingPrompt(true);
    try {
      await realtime.sendToSession(trimmed);
      setManualPrompt('');
      setSettingsOpen(false);
    } catch {
      toast.show({ label: t('voice.realtime.work.sendFailed'), variant: 'danger' });
    } finally {
      setSendingPrompt(false);
    }
  }, [manualPrompt, realtime, sendingPrompt, t, toast]);

  const savePreference = useCallback(
    (patch: Parameters<typeof savePreferences>[0]) => {
      void savePreferences(patch).catch(() => {
        toast.show({ label: t('settings.voice.saveFailed'), variant: 'danger' });
      });
    },
    [savePreferences, t, toast],
  );

  const agentName = agent?.name?.trim() || t('voice.realtime.transcript');
  const phaseLabel =
    call.phase === 'closed'
      ? ''
      : call.muted && call.phase === 'listening'
        ? t('voice.realtime.hint.muted')
        : t(PHASE_LABEL[call.phase]);
  const capabilities = call.vendorId
    ? getRealtimeCapabilities(call.vendorId, call.modelId)
    : undefined;
  const hasVendorPrefs = Boolean(
    capabilities &&
    (capabilities.supportsLanguage ||
      capabilities.supportsVadEagerness ||
      capabilities.supportsNoiseReduction),
  );

  const languageOptions = [
    { value: '', label: t('settings.voice.followAppLanguage') },
    { value: 'auto', label: t('settings.voice.realtime.languageAuto') },
    ...CALL_LANGUAGES.map((code) => ({
      value: code,
      label: APP_LANGUAGES.find((item) => item.value.startsWith(`${code}-`))?.label ?? code,
    })),
  ];
  const vadOptions: { value: RealtimeVadEagerness; label: string }[] = [
    { value: 'low', label: t('settings.voice.realtime.vadLow') },
    { value: 'auto', label: t('settings.voice.realtime.vadAuto') },
    { value: 'high', label: t('settings.voice.realtime.vadHigh') },
  ];
  const noiseOptions: { value: RealtimeNoiseReduction; label: string }[] = [
    { value: 'near_field', label: t('settings.voice.realtime.nearField') },
    { value: 'far_field', label: t('settings.voice.realtime.farField') },
  ];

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
    <>
      <RealtimeVoice.CallOverlay
        agentName={agentName}
        durationLabel={durationLabel}
        errorMessage={call.error ? t(voiceErrorCodeLabelKey(call.error)) : undefined}
        labels={{
          minimize: t('voice.realtime.minimize'),
          settings: t('voice.realtime.settings'),
          mute: t('voice.realtime.mute'),
          unmute: t('voice.realtime.unmute'),
          speaker: t('settings.voice.realtime.speaker'),
          earpiece: t('settings.voice.realtime.earpiece'),
          end: t('voice.realtime.end'),
          interrupt: t('voice.realtime.interrupt'),
          close: t('common.close'),
          retry: t('common.retry'),
        }}
        modelName={call.modelName}
        muted={call.muted}
        onDismiss={() => realtime.dismiss()}
        onEnd={() => void realtime.end()}
        onInterrupt={() => void realtime.interrupt()}
        onMinimize={handleMinimize}
        onOpenSettings={call.phase === 'closed' ? undefined : () => setSettingsOpen(true)}
        onRetry={() =>
          void realtime.reconnect().catch((error: unknown) => {
            toast.show({ label: t(voiceErrorLabelKey(error)), variant: 'danger' });
          })
        }
        onToggleMute={() => void realtime.setMuted(!call.muted)}
        onToggleRoute={handleToggleRoute}
        phase={call.phase}
        phaseLabel={phaseLabel}
        rawLevel={level}
        ready={ready}
        route={call.route}
        subtitle={<RealtimeVoiceSubtitle realtime={realtime} />}
        visualPhase={toVisualPhase(call.phase)}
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

      <BottomSheet
        onClose={() => setSettingsOpen(false)}
        open={settingsOpen}
        size="medium"
        testID="realtime-voice-settings-sheet"
        title={t('voice.realtime.settings')}
      >
        <ContentStack gap="section">
          {hasVendorPrefs ? (
            <ContentStack gap="group">
              <Section title={t('settings.voice.realtime.title')} variant="plain">
                {capabilities?.supportsLanguage ? (
                  <Section.SelectItem
                    label={t('settings.voice.realtime.language')}
                    onPress={() => setSubPicker('language')}
                    value={
                      languageOptions.find((item) => item.value === preferences.language)?.label ??
                      preferences.language
                    }
                  />
                ) : null}
                {capabilities?.supportsVadEagerness ? (
                  <Section.SelectItem
                    label={t('settings.voice.realtime.vadSensitivity')}
                    onPress={() => setSubPicker('vad')}
                    value={vadOptions.find((item) => item.value === preferences.vad)?.label}
                  />
                ) : null}
                {capabilities?.supportsNoiseReduction ? (
                  <Section.SelectItem
                    label={t('settings.voice.realtime.noiseReduction')}
                    onPress={() => setSubPicker('noise')}
                    value={
                      noiseOptions.find((item) => item.value === preferences.noiseReduction)?.label
                    }
                  />
                ) : null}
              </Section>
              <Typography.Caption tone="muted">
                {t('settings.voice.realtime.nextCall')}
              </Typography.Caption>
            </ContentStack>
          ) : null}

          {ready ? (
            <Section title={t('voice.realtime.work.send')} variant="plain">
              <ContentStack gap="group">
                <Input
                  accessibilityLabel={t('voice.realtime.text')}
                  onChangeText={setManualPrompt}
                  placeholder={t('voice.realtime.text')}
                  testID="realtime-send-session-input"
                  value={manualPrompt}
                />
                <Button
                  disabled={!manualPrompt.trim()}
                  loading={sendingPrompt}
                  onPress={() => void handleSendWork()}
                  size="sm"
                  testID="realtime-send-to-session"
                >
                  {t('voice.realtime.work.send')}
                </Button>
              </ContentStack>
            </Section>
          ) : null}
        </ContentStack>
      </BottomSheet>

      <OptionPickerBottomSheet<string>
        onClose={() => setSubPicker(null)}
        onValueChange={(language) => savePreference({ language })}
        open={subPicker === 'language'}
        options={languageOptions}
        selectedValue={preferences.language}
        size="medium"
        title={t('settings.voice.realtime.language')}
      />
      <OptionPickerBottomSheet<RealtimeVadEagerness>
        onClose={() => setSubPicker(null)}
        onValueChange={(vad) => savePreference({ vad })}
        open={subPicker === 'vad'}
        options={vadOptions}
        selectedValue={preferences.vad}
        size="compact"
        title={t('settings.voice.realtime.vadSensitivity')}
      />
      <OptionPickerBottomSheet<RealtimeNoiseReduction>
        onClose={() => setSubPicker(null)}
        onValueChange={(noiseReduction) => savePreference({ noiseReduction })}
        open={subPicker === 'noise'}
        options={noiseOptions}
        selectedValue={preferences.noiseReduction}
        size="compact"
        title={t('settings.voice.realtime.noiseReduction')}
      />
    </>
  );
}

/** App-wide single-instance Realtime Voice overlay (full-screen Doubao stage + floating minimized pill). */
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
