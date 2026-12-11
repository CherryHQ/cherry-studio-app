import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import { Button } from '@cherrystudio/ui/components';
import { spring } from '@cherrystudio/ui/motion';
import { useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import type { MessageListItem } from '@/frontend/components/Message';
import { useBackendModule } from '@/frontend/data';
import type {
  RealtimeVoiceCall,
  RealtimeVoiceModule,
  RealtimeVoiceTurn,
} from '@/shared/contracts/voice';

import { useRealtimeCall } from './useRealtimeCall';

const handedOffTranscripts = new WeakMap<RealtimeVoiceModule, string>();

function selectCall(call: RealtimeVoiceCall | null) {
  return call;
}

export function RealtimeVoiceLiveMessages({
  sessionId,
  messages,
}: {
  sessionId: string;
  messages: readonly MessageListItem[];
}) {
  const { realtime } = useBackendModule('voice');
  const call = useRealtimeCall(realtime, selectCall);
  const callId = call?.id;
  const hasSavedMessage = callId !== undefined && messages.some((message) => message.id === callId);
  useLayoutEffect(() => {
    // A later branch change or deletion cannot make the live copy visible again.
    if (hasSavedMessage) handedOffTranscripts.set(realtime, callId);
  }, [callId, hasSavedMessage, realtime]);
  if (
    call?.sessionId !== sessionId ||
    hasSavedMessage ||
    handedOffTranscripts.get(realtime) === call.id ||
    (call.phase === 'closed' && !call.transcriptMessageId && !call.persistFailed) ||
    !call.transcript.length
  )
    return null;
  return (
    <View className="gap-2 px-4 py-2" testID="realtime-live-messages">
      {call.transcript.map((turn) => (
        <LiveTurn key={turn.id} turn={turn} />
      ))}
    </View>
  );
}

/** A stable turn key plays once as the draft first appears and survives finalization. */
function LiveTurn({ turn }: { turn: RealtimeVoiceTurn }) {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(reduceMotion ? 1 : 0);
  useLayoutEffect(() => {
    progress.set(reduceMotion ? 1 : withSpring(1, spring.morph));
  }, [progress, reduceMotion]);
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, progress.get()),
    transform: [{ translateY: (1 - progress.get()) * 6 }],
  }));
  return (
    <Animated.View style={style}>
      <VoiceTurn turn={turn} />
    </Animated.View>
  );
}

function VoiceTurn({ turn }: { turn: RealtimeVoiceTurn }) {
  const { t } = useTranslation();
  const user = turn.role === 'user';
  return (
    <View
      className={
        user
          ? 'max-w-[85%] self-end rounded-2xl bg-secondary px-3 py-2'
          : 'max-w-[95%] self-start px-1 py-1'
      }
    >
      <Text className="text-xs text-muted-foreground">
        {t(user ? 'voice.realtime.you' : 'voice.realtime.assistant')}
      </Text>
      <Text className="text-base text-foreground" selectable>
        {turn.text}
      </Text>
    </View>
  );
}

export function RealtimeVoiceTranscript({ turns }: { turns: readonly RealtimeVoiceTurn[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <View className="items-start gap-2" testID="realtime-saved-transcript">
      <Button
        accessibilityState={{ expanded: open }}
        icon={<ChevronDownIcon />}
        onPress={() => setOpen(!open)}
        size="sm"
        variant="secondary"
      >
        {t('voice.realtime.transcript')}
      </Button>
      {open ? (
        <View className="w-full gap-2">
          {turns.map((turn) => (
            <VoiceTurn key={turn.id} turn={turn} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
