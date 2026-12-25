import BotIcon from '@cherrystudio/app-icons/icons/bot';
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import MessageSquareTextIcon from '@cherrystudio/app-icons/icons/message-square-text';
import MicIcon from '@cherrystudio/app-icons/icons/mic';
import MicOffIcon from '@cherrystudio/app-icons/icons/mic-off';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import Volume1Icon from '@cherrystudio/app-icons/icons/volume-1';
import Volume2Icon from '@cherrystudio/app-icons/icons/volume-2';
import XIcon from '@cherrystudio/app-icons/icons/x';
import type { ReactNode } from 'react';
import { Modal, Pressable, View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptics } from '../../../haptics';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { Button } from '../../button';
import { ShimmerText } from '../../shimmer-text';
import { TactilePressable } from '../../tactile-pressable';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';
import { RealtimeVoiceEdgeGlow } from '../realtime-voice-edge-glow';
import type { RealtimeVoiceCallOverlayProps } from '../realtime-voice.types';

const TOP_PADDING_OFFSET = 12;
const BOTTOM_PADDING_OFFSET = 24;

function CallDockAction({
  accessibilityLabel,
  active,
  destructive = false,
  disabled,
  icon,
  label,
  onPress,
  testID,
}: {
  accessibilityLabel: string;
  active?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  icon: ReactNode;
  label: string;
  onPress: () => void;
  testID: string;
}) {
  const circleClass = destructive ? 'bg-destructive' : active ? 'bg-foreground' : 'bg-secondary/85';

  return (
    <View className="w-20 items-center gap-2">
      <TactilePressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={active !== undefined ? { selected: active } : undefined}
        contentClassName={`size-15 items-center justify-center rounded-full ${circleClass}`}
        disabled={disabled}
        onPress={onPress}
        testID={testID}
      >
        {icon}
      </TactilePressable>
      <Typography.Caption
        align="center"
        emphasis={active ? 'medium' : undefined}
        numberOfLines={1}
        tone={active ? 'default' : 'muted'}
      >
        {label}
      </Typography.Caption>
    </View>
  );
}

/**
 * Gentle UI-thread breathing pedestal around the centered Agent avatar.
 * Purpose: tie vocal energy subtly to the central character while the perimeter edge glow carries main motion.
 * Trigger & owner: `RealtimeVoiceCallOverlay` `rawLevel` & `muted`.
 * Interruption: reads instantaneous `rawLevel` directly on the UI thread without queued springs.
 * Reduced-motion result: remains at fixed `scale: 1`.
 */
function VoiceAvatarAnchor({
  children,
  muted,
  rawLevel,
}: {
  children: ReactNode;
  muted: boolean;
  rawLevel: SharedValue<number>;
}) {
  const reducedMotion = useLiveReducedMotion();
  const breathStyle = useAnimatedStyle(() => {
    if (reducedMotion || muted) {
      return { opacity: muted ? 0.68 : 1, transform: [{ scale: 1 }] };
    }
    const level = Math.min(Math.max(rawLevel.get(), 0), 1);
    return {
      opacity: 1,
      transform: [{ scale: 1 + level * 0.055 }],
    };
  });

  return (
    <Animated.View
      className="size-28 items-center justify-center rounded-full bg-secondary/55"
      style={breathStyle}
    >
      {children}
    </Animated.View>
  );
}

export function RealtimeVoiceCallOverlay({
  agentName,
  avatar,
  phase,
  phaseLabel,
  rawLevel,
  muted,
  route,
  ready,
  captionsEnabled,
  durationLabel,
  subtitle,
  work,
  errorMessage,
  labels,
  onMinimize,
  onToggleCaptions,
  onToggleMute,
  onToggleRoute,
  onInterrupt,
  onEnd,
  onDismiss,
  onRetry,
}: RealtimeVoiceCallOverlayProps) {
  const insets = useSafeAreaInsets();
  const isClosed = phase === 'closed';
  const isConnecting = phase === 'connecting' || phase === 'reconnecting';
  const isEnding = phase === 'ending';
  const isBusyPhase = isConnecting || phase === 'thinking' || isEnding;
  const canInterrupt =
    ready && Boolean(onInterrupt) && (phase === 'speaking' || phase === 'thinking');
  const headerSubline = durationLabel ?? (phaseLabel || undefined);
  const speakerActive = route === 'speaker';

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
        {/* Edge-to-Edge Cool Glacier & Mint Perimeter Breathing Glow */}
        {!isClosed ? (
          <RealtimeVoiceEdgeGlow muted={muted} phase={phase} rawLevel={rawLevel} />
        ) : null}

        {/* Top Bar: Minimize | Agent + Clean Timer/Status | Instant Captions Toggle */}
        <View className="flex-row items-center justify-between px-5">
          {isClosed ? (
            <View className="w-24" />
          ) : (
            <View className="w-24 items-start">
              <TactilePressable
                accessibilityLabel={labels.minimize}
                accessibilityRole="button"
                contentClassName="size-10 items-center justify-center rounded-full bg-secondary/85"
                onPress={() => {
                  haptics.light();
                  onMinimize();
                }}
                testID="realtime-voice-minimize"
              >
                <Glyph icon={ChevronDownIcon} size="control" />
              </TactilePressable>
            </View>
          )}

          <View className="min-w-0 flex-1 items-center gap-0.5 px-2">
            <Typography.Body emphasis="strong" numberOfLines={1}>
              {agentName}
            </Typography.Body>
            {headerSubline ? (
              isBusyPhase && !durationLabel ? (
                <ShimmerText className="text-xs" numberOfLines={1}>
                  {headerSubline}
                </ShimmerText>
              ) : (
                <Typography.Caption
                  format="numeric"
                  numberOfLines={1}
                  testID="realtime-call-clock"
                  tone="muted"
                >
                  {headerSubline}
                </Typography.Caption>
              )
            ) : null}
          </View>

          {isClosed ? (
            <View className="w-24" />
          ) : (
            <View className="w-24 items-end">
              <TactilePressable
                accessibilityLabel={captionsEnabled ? labels.captionsOff : labels.captionsOn}
                accessibilityRole="button"
                accessibilityState={{ selected: captionsEnabled }}
                contentClassName={`h-10 flex-row items-center gap-1.5 rounded-full px-3.5 ${
                  captionsEnabled ? 'bg-secondary/90' : 'bg-secondary/45'
                }`}
                onPress={() => {
                  haptics.selection();
                  onToggleCaptions();
                }}
                testID="realtime-voice-captions"
              >
                <Glyph
                  icon={MessageSquareTextIcon}
                  size="inline"
                  tone={captionsEnabled ? 'default' : 'subtle'}
                />
                <Typography.Caption
                  emphasis={captionsEnabled ? 'medium' : undefined}
                  tone={captionsEnabled ? 'default' : 'subtle'}
                >
                  {labels.captions}
                </Typography.Caption>
              </TactilePressable>
            </View>
          )}
        </View>

        {isClosed ? (
          <View className="flex-1 items-center justify-center gap-5 px-8">
            <View className="size-16 items-center justify-center rounded-full bg-destructive/10">
              <Glyph icon={TriangleAlertIcon} size="action" tone="destructive" />
            </View>
            {errorMessage ? (
              <Typography.Body accessibilityRole="alert" align="center">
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
            {/* Serene Center Stage: Agent Avatar + Rolling Fade Captions */}
            <View className="flex-1 items-center justify-center px-7">
              <Pressable
                accessibilityLabel={canInterrupt ? labels.interrupt : phaseLabel}
                accessibilityRole={canInterrupt ? 'button' : 'none'}
                className="items-center"
                disabled={!canInterrupt}
                onPress={() => {
                  if (!canInterrupt) return;
                  haptics.medium();
                  onInterrupt?.();
                }}
                testID="realtime-interrupt"
              >
                {avatar ? (
                  <VoiceAvatarAnchor muted={muted} rawLevel={rawLevel}>
                    {avatar}
                  </VoiceAvatarAnchor>
                ) : null}
              </Pressable>

              <View className="mt-7 min-h-24 w-full max-w-88 items-center justify-start px-2">
                {subtitle}
              </View>
            </View>

            {/* Non-blocking Background Agent Work Pill */}
            {work ? (
              <View className="mb-5 px-6">
                <View className="flex-row items-center gap-2 self-center rounded-full bg-secondary/90 py-1.5 pr-2 pl-3.5">
                  <Pressable
                    accessibilityRole="button"
                    className="flex-row items-center gap-2 active:opacity-75"
                    onPress={() => {
                      haptics.light();
                      work.onInspect();
                    }}
                    testID="realtime-work-banner"
                  >
                    <Glyph fixed icon={BotIcon} size="inline" tone="muted" />
                    {work.running ? (
                      <ShimmerText className="font-medium text-xs" numberOfLines={1}>
                        {work.label}
                      </ShimmerText>
                    ) : (
                      <Typography.Caption emphasis="medium" numberOfLines={1}>
                        {work.label}
                      </Typography.Caption>
                    )}
                    <Glyph fixed icon={ChevronRightIcon} size="caption" tone="subtle" />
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

            {/* Bottom Labeled Controls: Mute | Speaker/Earpiece | End (X) */}
            <View className="flex-row items-start justify-center gap-8 px-6">
              <CallDockAction
                accessibilityLabel={muted ? labels.unmute : labels.mute}
                active={muted}
                disabled={!ready}
                icon={
                  muted ? (
                    <Glyph icon={MicOffIcon} size="control" tone="inverse" />
                  ) : (
                    <Glyph icon={MicIcon} size="control" />
                  )
                }
                label={muted ? labels.muted : labels.mute}
                onPress={() => {
                  haptics.light();
                  onToggleMute();
                }}
                testID="realtime-mute"
              />

              <CallDockAction
                accessibilityLabel={speakerActive ? labels.earpiece : labels.speaker}
                active={speakerActive}
                disabled={!ready}
                icon={
                  speakerActive ? (
                    <Glyph icon={Volume2Icon} size="control" tone="inverse" />
                  ) : (
                    <Glyph icon={Volume1Icon} size="control" />
                  )
                }
                label={speakerActive ? labels.speaker : labels.earpiece}
                onPress={() => {
                  haptics.light();
                  onToggleRoute();
                }}
                testID="realtime-route"
              />

              <CallDockAction
                accessibilityLabel={labels.end}
                destructive
                disabled={isEnding}
                icon={<XIcon className="text-destructive-foreground" size={22} />}
                label={labels.endShort}
                onPress={() => {
                  haptics.medium();
                  onEnd();
                }}
                testID="realtime-end"
              />
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}
