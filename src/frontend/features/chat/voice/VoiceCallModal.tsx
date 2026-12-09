import AudioLinesIcon from '@cherrystudio/app-icons/icons/audio-lines';
import MessageSquareTextIcon from '@cherrystudio/app-icons/icons/message-square-text';
import MicIcon from '@cherrystudio/app-icons/icons/mic';
import SendIcon from '@cherrystudio/app-icons/icons/send';
import Settings2Icon from '@cherrystudio/app-icons/icons/settings-2';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import Volume2Icon from '@cherrystudio/app-icons/icons/volume-2';
import XIcon from '@cherrystudio/app-icons/icons/x';
import {
  Alert,
  BottomSheetProvider,
  Button,
  Input,
  OptionPickerBottomSheet,
  Spinner,
  Toast,
  type ToastController,
  useToast,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import { useRouter } from 'expo-router';
import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMultiplePreferences } from '@/frontend/data';
import { useAgentSession } from '@/frontend/hooks/agent';
import { voiceErrorCodeLabelKey } from '@/frontend/utils/voiceErrorLabel';
import type {
  VoiceCallAgentTarget,
  VoiceCallRoute,
  VoiceCallSnapshot,
  VoiceCallVendorId,
} from '@/shared/contracts/voice';

import { isVoiceCallActive, useVoiceCall } from './useVoiceCall';
import {
  buildVoiceCallStartOptions,
  formatCallDuration,
  VOICE_CALL_PREFERENCES,
  voiceCallPhaseLabelKey,
  voiceCallRouteLabelKey,
} from './voiceCallOptions';
import { VoiceCallOrb } from './VoiceCallOrb';

const ROUTES = ['speaker', 'earpiece', 'bluetooth'] as const satisfies readonly VoiceCallRoute[];
const VENDOR_LABEL_KEYS = {
  openai: 'settings.voice.engine.openai',
  gemini: 'settings.voice.engine.gemini',
  volcengine: 'settings.voice.engine.volcengine',
} satisfies Record<VoiceCallVendorId, string>;

type VoiceCallPresentationProps = {
  agentTarget: VoiceCallAgentTarget;
  instructions?: string;
  onClose: () => void;
};

export function VoiceCallModal({ open, ...props }: VoiceCallPresentationProps & { open: boolean }) {
  return open ? <VoiceCallPresentation {...props} /> : null;
}

function VoiceCallPresentation({ agentTarget, instructions, onClose }: VoiceCallPresentationProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const [isShown, setIsShown] = useState(false);
  const [isRouteOpen, setIsRouteOpen] = useState(false);

  const openSettings = () => {
    onClose();
    router.push('/settings/voice');
  };

  return (
    <Modal
      animationType="slide"
      navigationBarTranslucent
      onRequestClose={isRouteOpen ? () => setIsRouteOpen(false) : onClose}
      onShow={() => setIsShown(true)}
      presentationStyle="fullScreen"
      statusBarTranslucent
      testID="voice-call-modal"
      visible
    >
      <GestureHandlerRootView>
        <SafeAreaProvider>
          <BottomSheetProvider>
            <Toast.Provider>
              <Alert.Provider
                labels={{ cancel: t('common.cancel'), ok: t('common.ok') }}
                withinModal
              >
                <VoiceCallContent
                  agentTarget={agentTarget}
                  configurationToast={toast}
                  instructions={instructions}
                  isRouteOpen={isRouteOpen}
                  isShown={isShown}
                  onClose={onClose}
                  onRouteOpenChange={setIsRouteOpen}
                  onSettings={openSettings}
                />
              </Alert.Provider>
            </Toast.Provider>
          </BottomSheetProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

function VoiceCallContent({
  agentTarget,
  configurationToast,
  instructions,
  isRouteOpen,
  isShown,
  onClose,
  onRouteOpenChange,
  onSettings,
}: VoiceCallPresentationProps & {
  configurationToast: ToastController;
  isRouteOpen: boolean;
  isShown: boolean;
  onRouteOpenChange: (open: boolean) => void;
  onSettings: () => void;
}) {
  const { t } = useTranslation();
  const { bottom, left, right, top } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [preferences] = useMultiplePreferences(VOICE_CALL_PREFERENCES);
  // The first Agent request can create this draft's Session. Subsequent calls should reuse it.
  const { data: session } = useAgentSession(
    agentTarget.agentId ? agentTarget.sessionId : undefined,
  );
  const [isTextOpen, setIsTextOpen] = useState(false);
  const [text, setText] = useState('');
  const {
    snapshot,
    level,
    elapsedSeconds,
    start,
    stop,
    toggleMute,
    setRoute,
    interrupt,
    sendText,
  } = useVoiceCall({ onNeedsConfiguration: onSettings, configurationToast });
  const phase = isShown ? snapshot.phase : 'connecting';
  const isActive = isVoiceCallActive(phase);
  const isRunning = isActive || phase === 'connecting';
  const canInterrupt = phase === 'speaking' || phase === 'thinking';
  const canSendText = isActive && text.trim().length > 0;
  const hasTranscript =
    snapshot.turns.length > 0 || snapshot.liveUserTranscript || snapshot.liveAssistantTranscript;
  const mode = (isShown && snapshot.mode) || preferences.callMode;
  const vendor = (isShown && snapshot.vendorId) || preferences.callVendor;
  const badge =
    mode === 's2s'
      ? t('voice.call.realtimeBadge', { vendor: t(VENDOR_LABEL_KEYS[vendor]) })
      : t('voice.call.agentBadge');

  const startCall = () => {
    const options = buildVoiceCallStartOptions(
      preferences,
      session ? { ...agentTarget, agentId: undefined } : agentTarget,
      instructions,
    );
    void start(options);
  };
  const startOnShow = useEffectEvent(startCall);
  // Start once the native window is ready to host the system microphone prompt.
  useLayoutEffect(() => {
    if (isShown) startOnShow();
  }, [isShown]);

  const dismiss = (leave: () => void) => {
    if (isShown && isRunning) void stop();
    else haptics.light();
    leave();
  };

  const submitText = () => {
    if (!canSendText) return;
    haptics.light();
    sendText(text);
    setText('');
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1 bg-background"
    >
      <View
        className="flex-1 items-center gap-2"
        style={{
          paddingTop: top + 8,
          paddingBottom: Math.max(bottom, 12),
          paddingLeft: left + 16,
          paddingRight: right + 16,
        }}
      >
        <View className="w-full max-w-lg flex-row items-center gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <Text
              className="shrink rounded-full bg-secondary px-3 py-1 text-xs font-medium text-foreground"
              numberOfLines={1}
            >
              {badge}
            </Text>
            <Text className="font-mono text-xs text-muted-foreground tabular-nums">
              {formatCallDuration(elapsedSeconds)}
            </Text>
          </View>
          <Button
            accessibilityLabel={t('voice.call.settings')}
            icon={<Settings2Icon />}
            onPress={() => dismiss(onSettings)}
            shape="pill"
            size="footer"
            variant="ghost"
          />
          <Button
            accessibilityLabel={t('common.close')}
            icon={<XIcon />}
            onPress={() => dismiss(onClose)}
            shape="pill"
            size="footer"
            variant="ghost"
          />
        </View>

        <View className="min-h-0 w-full max-w-lg flex-1">
          <View className="min-h-0 flex-1 items-center justify-center gap-2">
            <View className={height < 600 || isTextOpen ? 'w-24 shrink' : 'w-48 shrink'}>
              <VoiceCallOrb
                interruptLabel={t('voice.call.interrupt')}
                level={level}
                onInterrupt={interrupt}
                phase={phase}
              />
            </View>
            <Text
              accessibilityLiveRegion="polite"
              className="text-center text-xl font-semibold text-foreground"
            >
              {t(voiceCallPhaseLabelKey(phase))}
            </Text>
            {canInterrupt ? (
              <Text className="text-center text-sm text-muted-foreground">
                {t('voice.call.interruptHint')}
              </Text>
            ) : null}
            {phase === 'error' && snapshot.errorCode ? (
              <Text className="text-center text-sm text-muted-foreground">
                {t(voiceErrorCodeLabelKey(snapshot.errorCode))}
              </Text>
            ) : null}
            {isShown && snapshot.activeDelegation ? (
              <View
                className="max-w-full flex-row items-center gap-2 rounded-full border border-border bg-secondary px-3.5 py-2"
                testID="voice-call-delegation"
              >
                <SparklesIcon className="size-4 text-foreground" />
                <Text className="shrink text-sm text-foreground" numberOfLines={1}>
                  {snapshot.activeDelegation.task}
                </Text>
                <Spinner size="sm" />
              </View>
            ) : null}
          </View>
          {isShown && hasTranscript ? (
            <VoiceCallTranscript
              liveAssistantTranscript={snapshot.liveAssistantTranscript}
              liveUserTranscript={snapshot.liveUserTranscript}
              turns={snapshot.turns}
            />
          ) : null}
        </View>

        {isTextOpen && isActive ? (
          <View className="w-full max-w-sm flex-row items-center gap-2">
            <Input
              accessibilityLabel={t('voice.call.textPlaceholder')}
              className="min-w-0 flex-1 rounded-full px-3"
              onChangeText={setText}
              onSubmitEditing={submitText}
              placeholder={t('voice.call.textPlaceholder')}
              returnKeyType="send"
              submitBehavior="submit"
              value={text}
            />
            <Button
              accessibilityLabel={t('chat.input.action.sendMessage')}
              disabled={!canSendText}
              icon={<SendIcon />}
              onPress={submitText}
              shape="pill"
              size="footer"
            />
          </View>
        ) : null}

        <View className="w-full max-w-sm items-center gap-2">
          <View className="flex-row items-center gap-2 rounded-full border border-border bg-card px-2 py-1">
            <Button
              accessibilityLabel={t('voice.call.audioOutputLabel', {
                route: t(voiceCallRouteLabelKey(snapshot.route)),
              })}
              disabled={!isShown || !isRunning}
              haptic="light"
              icon={<Volume2Icon />}
              onPress={() => {
                Keyboard.dismiss();
                onRouteOpenChange(true);
              }}
              shape="pill"
              size="footer"
              testID="voice-call-route"
              variant="ghost"
            />
            <Button
              accessibilityLabel={t(snapshot.muted ? 'voice.call.unmute' : 'voice.call.mute')}
              accessibilityState={{ selected: snapshot.muted }}
              disabled={!isShown || !isRunning}
              icon={<MicIcon />}
              onPress={() => void toggleMute()}
              shape="pill"
              size="footer"
              testID="voice-call-mute"
              variant={snapshot.muted ? 'default' : 'ghost'}
            />
            <Button
              accessibilityLabel={t(isTextOpen ? 'voice.call.hideText' : 'voice.call.showText')}
              accessibilityState={{ expanded: isTextOpen }}
              disabled={!isActive}
              haptic="light"
              icon={<MessageSquareTextIcon />}
              onPress={() => {
                if (isTextOpen) Keyboard.dismiss();
                setIsTextOpen(!isTextOpen);
              }}
              shape="pill"
              size="footer"
              variant={isTextOpen ? 'tonal' : 'ghost'}
            />
            <Button
              accessibilityLabel={t('voice.call.interrupt')}
              disabled={!canInterrupt}
              icon={<SquareIcon />}
              onPress={interrupt}
              shape="pill"
              size="footer"
              testID="voice-call-interrupt"
              variant="ghost"
            />
          </View>
          <Button
            disabled={!isShown}
            haptic={isRunning ? false : 'light'}
            icon={isRunning ? undefined : <AudioLinesIcon />}
            onPress={() => {
              if (isRunning) {
                Keyboard.dismiss();
                void stop();
              } else {
                startCall();
              }
            }}
            shape="pill"
            size="footer"
            testID="voice-call-hangup"
            variant={isRunning ? 'destructive' : 'default'}
          >
            {t(isRunning ? 'voice.call.hangUp' : 'voice.call.callAgain')}
          </Button>
        </View>
      </View>
      <OptionPickerBottomSheet
        onClose={() => onRouteOpenChange(false)}
        onClosed={() => onRouteOpenChange(false)}
        onValueChange={(route) => void setRoute(route)}
        open={isRouteOpen && isRunning}
        options={ROUTES.map((route) => ({ value: route, label: t(voiceCallRouteLabelKey(route)) }))}
        selectedValue={snapshot.route}
        size="compact"
        title={t('voice.call.audioOutput')}
      />
    </KeyboardAvoidingView>
  );
}

function VoiceCallTranscript({
  turns,
  liveUserTranscript,
  liveAssistantTranscript,
}: Pick<VoiceCallSnapshot, 'turns' | 'liveUserTranscript' | 'liveAssistantTranscript'>) {
  const { t } = useTranslation();
  const reducedMotion = useLiveReducedMotion();
  const scroll = useRef<ScrollViewInstance>(null);
  const isFollowing = useRef(true);

  const updateFollowing = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    isFollowing.current = contentSize.height - layoutMeasurement.height - contentOffset.y < 24;
  };

  const you = t('voice.call.transcript.you');
  const assistant = t('voice.call.transcript.assistant');

  return (
    <ScrollView
      className="max-h-48 min-h-0 grow-0"
      contentContainerClassName="gap-3 px-1 py-2"
      keyboardShouldPersistTaps="handled"
      onContentSizeChange={() => {
        if (isFollowing.current) scroll.current?.scrollToEnd({ animated: !reducedMotion });
      }}
      onMomentumScrollEnd={updateFollowing}
      onScrollBeginDrag={() => {
        isFollowing.current = false;
      }}
      onScrollEndDrag={updateFollowing}
      ref={scroll}
    >
      {turns.map((turn) => (
        <View className="gap-2" key={turn.id}>
          {turn.userText ? <TranscriptLine label={you} text={turn.userText} /> : null}
          {turn.assistantText || turn.interrupted ? (
            <TranscriptLine
              badge={turn.interrupted ? t('voice.call.transcript.interrupted') : undefined}
              label={assistant}
              text={turn.assistantText}
            />
          ) : null}
        </View>
      ))}
      {liveUserTranscript ? <TranscriptLine label={you} text={liveUserTranscript} /> : null}
      {liveAssistantTranscript ? (
        <TranscriptLine label={assistant} text={liveAssistantTranscript} />
      ) : null}
    </ScrollView>
  );
}

function TranscriptLine({ badge, label, text }: { badge?: string; label: string; text: string }) {
  return (
    <View className="gap-0.5">
      <View className="flex-row flex-wrap items-center gap-2">
        <Text className="text-xs font-medium text-muted-foreground">{label}</Text>
        {badge ? (
          <Text className="rounded-full bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
            {badge}
          </Text>
        ) : null}
      </View>
      {text ? <Text className="text-sm text-foreground">{text}</Text> : null}
    </View>
  );
}
