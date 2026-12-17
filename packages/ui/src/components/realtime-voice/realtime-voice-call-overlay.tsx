import BotIcon from '@cherrystudio/app-icons/icons/bot';
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import MicIcon from '@cherrystudio/app-icons/icons/mic';
import MicOffIcon from '@cherrystudio/app-icons/icons/mic-off';
import PhoneIcon from '@cherrystudio/app-icons/icons/phone';
import PhoneOffIcon from '@cherrystudio/app-icons/icons/phone-off';
import SlidersHorizontalIcon from '@cherrystudio/app-icons/icons/sliders-horizontal';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import Volume2Icon from '@cherrystudio/app-icons/icons/volume-2';
import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptics } from '../../haptics';
import { useThemeColor } from '../../utils/use-theme-color';
import { Button } from '../button';
import { Spinner } from '../loading/spinner';
import { ShimmerText } from '../shimmer-text';
import { TactilePressable } from '../tactile-pressable';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import {
  VoiceVisualizerBackdrop,
  VoiceVisualizerRoot,
  VoiceVisualizerStage,
} from '../voice-visualizer/voice-visualizer-slots';
import type { RealtimeVoiceCallOverlayProps } from './realtime-voice.types';

const TOP_PADDING_OFFSET = 12;
const BOTTOM_PADDING_OFFSET = 28;
const STAGE_HEIGHT = 200;
const BACKDROP_HEIGHT = 320;

export function RealtimeVoiceCallOverlay({
  agentName,
  modelName,
  phase,
  phaseLabel,
  visualPhase,
  rawLevel,
  muted,
  route,
  ready,
  durationLabel,
  subtitle,
  work,
  errorMessage,
  labels,
  onMinimize,
  onOpenSettings,
  onToggleMute,
  onToggleRoute,
  onInterrupt,
  onEnd,
  onDismiss,
  onRetry,
}: RealtimeVoiceCallOverlayProps) {
  const insets = useSafeAreaInsets();
  const mutedColor = useThemeColor('muted-foreground');
  const isClosed = phase === 'closed';
  const isConnecting = phase === 'connecting' || phase === 'reconnecting';
  const isEnding = phase === 'ending';
  const canInterrupt =
    ready && Boolean(onInterrupt) && (phase === 'speaking' || phase === 'thinking');
  const headerMeta = durationLabel
    ? modelName
      ? `${modelName} · ${durationLabel}`
      : durationLabel
    : modelName;

  const handleRequestClose = () => {
    if (isClosed) {
      onDismiss?.();
    } else {
      onMinimize();
    }
  };

  return (
    <Modal
      animationType="fade"
      hardwareAccelerated
      navigationBarTranslucent
      onRequestClose={handleRequestClose}
      presentationStyle="overFullScreen"
      statusBarTranslucent
      transparent
      visible
    >
      <View
        className="flex-1 bg-background"
        style={{
          paddingBottom: insets.bottom + BOTTOM_PADDING_OFFSET,
          paddingTop: insets.top + TOP_PADDING_OFFSET,
        }}
        testID="realtime-voice-overlay"
      >
        <VoiceVisualizerRoot paused={isClosed || muted} phase={visualPhase} rawLevel={rawLevel}>
          <View className="absolute inset-x-0 bottom-0" pointerEvents="none">
            <VoiceVisualizerBackdrop height={BACKDROP_HEIGHT} testID="realtime-voice-backdrop" />
          </View>

          {/* Top Bar: Minimize | Agent + Meta/Timer | Settings */}
          <View className="flex-row items-center justify-between px-5">
            {isClosed ? (
              <View className="size-11" />
            ) : (
              <TactilePressable
                accessibilityLabel={labels.minimize}
                accessibilityRole="button"
                contentClassName="size-11 items-center justify-center rounded-full border border-border bg-card"
                onPress={() => {
                  haptics.light();
                  onMinimize();
                }}
                testID="realtime-voice-minimize"
              >
                <Glyph icon={ChevronDownIcon} size="control" />
              </TactilePressable>
            )}

            <View className="min-w-0 flex-1 items-center px-3">
              <Typography.SectionTitle emphasis="strong" numberOfLines={1}>
                {agentName}
              </Typography.SectionTitle>
              {headerMeta ? (
                <Typography.Caption
                  format="numeric"
                  numberOfLines={1}
                  testID="realtime-call-clock"
                  tone="muted"
                >
                  {headerMeta}
                </Typography.Caption>
              ) : null}
            </View>

            {!isClosed && onOpenSettings ? (
              <TactilePressable
                accessibilityLabel={labels.settings}
                accessibilityRole="button"
                contentClassName="size-11 items-center justify-center rounded-full border border-border bg-card"
                onPress={() => {
                  haptics.light();
                  onOpenSettings();
                }}
                testID="realtime-voice-settings"
              >
                <Glyph icon={SlidersHorizontalIcon} size="control" />
              </TactilePressable>
            ) : (
              <View className="size-11" />
            )}
          </View>

          {isClosed ? (
            <View className="flex-1 items-center justify-center gap-5 px-8">
              <View className="size-16 items-center justify-center rounded-full bg-destructive/10">
                <Glyph icon={TriangleAlertIcon} size="action" tone="destructive" />
              </View>
              {errorMessage ? (
                <Typography.Body align="center" accessibilityRole="alert">
                  {errorMessage}
                </Typography.Body>
              ) : null}
              <View className="flex-row items-center gap-3 pt-2">
                {onDismiss ? (
                  <Button
                    onPress={onDismiss}
                    size="default"
                    testID="realtime-voice-close"
                    variant="secondary"
                  >
                    {labels.close}
                  </Button>
                ) : null}
                {onRetry ? (
                  <Button
                    onPress={onRetry}
                    size="default"
                    testID="realtime-voice-retry"
                    variant="default"
                  >
                    {labels.retry}
                  </Button>
                ) : null}
              </View>
            </View>
          ) : (
            <>
              {/* Center Doubao-style Hero Stage: Audio-Reactive Visualizer + Live Subtitles */}
              <View className="flex-1 items-center justify-center px-6">
                <Pressable
                  accessibilityLabel={canInterrupt ? labels.interrupt : phaseLabel}
                  accessibilityRole={canInterrupt ? 'button' : 'none'}
                  className="w-full items-center"
                  disabled={!canInterrupt}
                  onPress={() => {
                    if (!canInterrupt) return;
                    haptics.medium();
                    onInterrupt?.();
                  }}
                  testID="realtime-interrupt"
                >
                  <View className="w-full items-center">
                    <VoiceVisualizerStage height={STAGE_HEIGHT} testID="realtime-voice-stage" />
                  </View>

                  <View className="mt-2 min-h-8 flex-row items-center gap-2 rounded-full border border-border bg-card px-4 py-1.5">
                    {isConnecting || phase === 'thinking' || isEnding ? (
                      <Spinner color={mutedColor} size="sm" />
                    ) : (
                      <View
                        className={`size-2 rounded-full ${muted ? 'bg-destructive' : 'bg-success'}`}
                      />
                    )}
                    <Typography.Caption emphasis="medium" tone="muted">
                      {phaseLabel}
                    </Typography.Caption>
                  </View>
                </Pressable>

                <View className="mt-6 max-h-44 w-full items-center justify-center px-2">
                  {subtitle}
                </View>
              </View>

              {/* Non-blocking Dual-Brain Agent Work Banner */}
              {work ? (
                <View className="mb-5 px-6">
                  <View className="flex-row items-center gap-2 self-center rounded-full border border-border bg-card py-1.5 pr-2 pl-3.5 shadow-sm">
                    <Pressable
                      accessibilityRole="button"
                      className="flex-row items-center gap-2 active:opacity-75"
                      onPress={() => {
                        haptics.light();
                        work.onInspect();
                      }}
                      testID="realtime-work-banner"
                    >
                      <Glyph icon={BotIcon} size="inline" tone="muted" fixed />
                      {work.running ? (
                        <ShimmerText className="font-medium text-xs" numberOfLines={1}>
                          {work.label}
                        </ShimmerText>
                      ) : (
                        <Typography.Caption emphasis="medium" numberOfLines={1}>
                          {work.label}
                        </Typography.Caption>
                      )}
                      <Glyph icon={ChevronRightIcon} size="caption" tone="subtle" fixed />
                    </Pressable>
                    {work.running && work.onStop ? (
                      <Button
                        accessibilityLabel={work.stopLabel ?? work.label}
                        haptic="light"
                        icon={<SquareIcon className="text-foreground" size={12} />}
                        onPress={work.onStop}
                        shape="pill"
                        size="xs"
                        testID="realtime-stop-agent"
                        variant="secondary"
                      />
                    ) : null}
                  </View>
                </View>
              ) : null}

              {/* Bottom Doubao 3-Button Circular Action Dock */}
              <View className="flex-row items-center justify-center gap-8 px-6">
                <TactilePressable
                  accessibilityLabel={muted ? labels.unmute : labels.mute}
                  accessibilityRole="button"
                  accessibilityState={{ selected: muted }}
                  contentClassName={`size-14 items-center justify-center rounded-full ${
                    muted ? 'bg-destructive' : 'border border-border bg-card'
                  }`}
                  disabled={!ready}
                  onPress={() => {
                    haptics.light();
                    onToggleMute();
                  }}
                  testID="realtime-mute"
                >
                  {muted ? (
                    <MicOffIcon className="text-destructive-foreground" size={22} />
                  ) : (
                    <Glyph icon={MicIcon} size="control" />
                  )}
                </TactilePressable>

                <TactilePressable
                  accessibilityLabel={labels.end}
                  accessibilityRole="button"
                  contentClassName="size-16 items-center justify-center rounded-full bg-destructive shadow-md"
                  disabled={isEnding}
                  onPress={() => {
                    haptics.medium();
                    onEnd();
                  }}
                  testID="realtime-end"
                >
                  <PhoneOffIcon className="text-destructive-foreground" size={24} />
                </TactilePressable>

                <TactilePressable
                  accessibilityLabel={route === 'speaker' ? labels.earpiece : labels.speaker}
                  accessibilityRole="button"
                  accessibilityState={{ selected: route === 'speaker' }}
                  contentClassName={`size-14 items-center justify-center rounded-full ${
                    route === 'speaker' ? 'bg-foreground' : 'border border-border bg-card'
                  }`}
                  disabled={!ready}
                  onPress={() => {
                    haptics.light();
                    onToggleRoute();
                  }}
                  testID="realtime-route"
                >
                  {route === 'speaker' ? (
                    <Glyph icon={Volume2Icon} size="control" tone="inverse" />
                  ) : (
                    <Glyph icon={PhoneIcon} size="control" />
                  )}
                </TactilePressable>
              </View>
            </>
          )}
        </VoiceVisualizerRoot>
      </View>
    </Modal>
  );
}
