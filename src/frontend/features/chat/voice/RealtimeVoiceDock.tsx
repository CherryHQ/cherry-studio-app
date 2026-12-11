import SendIcon from '@cherrystudio/app-icons/icons/send';
import { Button, Input, Surface, useToast } from '@cherrystudio/ui/components';
import { type PropsWithChildren, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { useElapsedTime } from '@/frontend/hooks/useElapsedTime';
import { voiceErrorCodeLabelKey, voiceErrorLabelKey } from '@/frontend/utils/voiceErrorLabel';
import type {
  RealtimeVoiceCall,
  RealtimeVoiceModule,
  RealtimeVoiceWork,
} from '@/shared/contracts/voice';

import { RealtimeVoiceVisualizer } from './RealtimeVoiceVisualizer';
import { useRealtimeCall } from './useRealtimeCall';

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

export function RealtimeVoiceSlot({
  children,
  sessionId,
}: PropsWithChildren<{ sessionId: string }>) {
  const { realtime } = useBackendModule('voice');
  const call = useRealtimeCall(realtime, selectCall);
  const [dismissed, setDismissed] = useState<string>();
  if (
    call?.sessionId !== sessionId ||
    (call.phase === 'closed' && (!call.error || call.id === dismissed))
  )
    return children;
  return (
    <RealtimeVoiceDock
      key={call.id}
      call={call}
      realtime={realtime}
      onDismiss={() => setDismissed(call.id)}
    />
  );
}

function CallClock({ startedAt, running }: { startedAt: number; running: boolean }) {
  const [offset] = useState(() => Math.max(0, Date.now() - startedAt));
  const elapsed = Math.floor((offset + useElapsedTime(running)) / 1000);
  return (
    <Text className="text-xs text-muted-foreground tabular-nums" testID="realtime-call-clock">
      {`${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`}
    </Text>
  );
}

function canStopWork(work: RealtimeVoiceWork) {
  return (
    work.status === 'queued' ||
    work.status === 'running' ||
    work.status === 'awaiting-approval' ||
    work.status === 'awaiting-input'
  );
}

export function RealtimeVoiceDock({
  call,
  realtime,
  onDismiss,
}: {
  call: RealtimeVoiceCall;
  realtime: RealtimeVoiceModule;
  onDismiss(): void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [sendingWork, setSendingWork] = useState(false);
  const input = text.trim();
  const { phase, startedAt, muted, route, work } = call;
  const ready = startedAt !== null && phase !== 'ending' && phase !== 'closed';

  async function sendWork() {
    if (!input || sendingWork) return;
    setSendingWork(true);
    try {
      await realtime.sendToSession(input);
      setText((current) => (current === text ? '' : current));
    } catch {
      toast.show({ label: t('voice.realtime.work.sendFailed'), variant: 'danger' });
    } finally {
      setSendingWork(false);
    }
  }

  function sendText() {
    if (!ready || !input) return;
    realtime.sendText(input);
    setText('');
  }

  return (
    <Surface shape="rounded" testID="realtime-voice-dock">
      <View className="gap-2 px-3 py-2">
        {phase === 'closed' ? (
          <View className="gap-2">
            <Text className="text-sm text-foreground" accessibilityRole="alert">
              {t(voiceErrorCodeLabelKey(call.error))}
            </Text>
            <View className="flex-row justify-end gap-2">
              <Button size="sm" variant="ghost" onPress={onDismiss}>
                {t('common.close')}
              </Button>
              <Button
                size="sm"
                onPress={() =>
                  void realtime
                    .reconnect()
                    .catch((error: unknown) =>
                      toast.show({ label: t(voiceErrorLabelKey(error)), variant: 'danger' }),
                    )
                }
              >
                {t('common.retry')}
              </Button>
            </View>
          </View>
        ) : (
          <>
            <View className="flex-row items-center justify-between gap-2">
              <Text className="shrink rounded-full bg-secondary px-2 py-1 text-xs font-medium text-foreground">
                {t(PHASE_LABEL[phase])}
              </Text>
              <RealtimeVoiceVisualizer realtime={realtime} />
              {startedAt !== null ? <CallClock startedAt={startedAt} running={ready} /> : null}
            </View>
            {ready ? (
              <View className="flex-row items-center gap-2">
                <View className="min-w-0 flex-1">
                  <Input
                    accessibilityLabel={t('voice.realtime.text')}
                    onChangeText={setText}
                    onSubmitEditing={sendText}
                    placeholder={t('voice.realtime.text')}
                    returnKeyType="send"
                    testID="realtime-text-input"
                    value={text}
                  />
                </View>
                <Button
                  accessibilityLabel={t('voice.realtime.sendText')}
                  disabled={!input}
                  icon={<SendIcon />}
                  onPress={sendText}
                  size="sm"
                  variant="ghost"
                  testID="realtime-send-text"
                />
              </View>
            ) : null}
            {work || ready ? (
              <View className="flex-row flex-wrap items-center justify-between gap-1 rounded-xl bg-secondary px-2 py-1">
                {work ? (
                  <Text accessibilityLiveRegion="polite" className="shrink text-xs text-foreground">
                    {t(WORK_LABEL[work.status])}
                  </Text>
                ) : null}
                {work && canStopWork(work) ? (
                  <Button
                    disabled={!ready}
                    size="xs"
                    variant="ghost"
                    testID="realtime-stop-agent"
                    onPress={() =>
                      void realtime.stopWork().catch(() =>
                        toast.show({
                          label: t('voice.realtime.work.stopFailed'),
                          variant: 'danger',
                        }),
                      )
                    }
                  >
                    {t('voice.realtime.work.stop')}
                  </Button>
                ) : null}
                {ready ? (
                  <Button
                    disabled={!input}
                    loading={sendingWork}
                    size="xs"
                    variant="ghost"
                    testID="realtime-send-to-session"
                    onPress={() => void sendWork()}
                  >
                    {t('voice.realtime.work.send')}
                  </Button>
                ) : null}
              </View>
            ) : null}
            <View className="flex-row flex-wrap items-center justify-end gap-1">
              <Button
                disabled={!ready}
                size="xs"
                variant="ghost"
                onPress={() => void realtime.setMuted(!muted)}
                testID="realtime-mute"
              >
                {t(muted ? 'voice.realtime.unmute' : 'voice.realtime.mute')}
              </Button>
              <Button
                disabled={!ready || (phase !== 'speaking' && phase !== 'thinking')}
                size="xs"
                variant="ghost"
                onPress={() => void realtime.interrupt()}
                testID="realtime-interrupt"
              >
                {t('voice.realtime.interrupt')}
              </Button>
              <Button
                disabled={!ready}
                size="xs"
                variant="ghost"
                onPress={() => void realtime.setRoute(route === 'speaker' ? 'earpiece' : 'speaker')}
                testID="realtime-route"
              >
                {t(
                  route === 'speaker'
                    ? 'settings.voice.realtime.speaker'
                    : 'settings.voice.realtime.earpiece',
                )}
              </Button>
              <Button
                disabled={phase === 'ending'}
                size="xs"
                variant="destructive"
                onPress={() => void realtime.end()}
                testID="realtime-end"
              >
                {t('voice.realtime.end')}
              </Button>
            </View>
          </>
        )}
      </View>
    </Surface>
  );
}
