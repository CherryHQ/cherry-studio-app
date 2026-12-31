import CheckIcon from '@cherrystudio/app-icons/icons/check';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Spinner } from '@ui/components/loading/spinner';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Glyph } from '@ui/components/typography/glyph';
import { haptics } from '@ui/haptics';
import { Modal, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import {
  VoiceVisualizerBackdrop,
  VoiceVisualizerRoot,
  VoiceVisualizerStage,
} from '../voice-visualizer-slots';
import type { VoiceVisualizerOverlayProps } from '../voice-visualizer.types';

/**
 * Full-screen voice dictation modal owning live backdrop/stage waveform slots, safe-area inset
 * framing, status pill chrome, transcript slot, and cancel/finish tactile controls.
 */
export function VoiceDictationOverlay({
  cancelLabel,
  finishLabel,
  onCancel,
  onFinish,
  onShow,
  phase,
  rawLevel,
  status,
  transcript,
}: VoiceVisualizerOverlayProps) {
  const insets = useSafeAreaInsets();
  const glyphColor = useResolveClassNames('text-background').color;

  return (
    <Modal
      animationType="fade"
      hardwareAccelerated
      navigationBarTranslucent
      onRequestClose={onCancel}
      onShow={onShow}
      presentationStyle="overFullScreen"
      statusBarTranslucent
      transparent
      visible
    >
      <View
        className="flex-1 bg-background"
        style={{ paddingBottom: insets.bottom + 28, paddingTop: insets.top + 20 }}
        testID="chat-voice-overlay"
      >
        <VoiceVisualizerRoot phase={phase} rawLevel={rawLevel}>
          <View className="absolute inset-x-0 bottom-0" pointerEvents="none">
            <VoiceVisualizerBackdrop height={340} testID="chat-voice-backdrop" />
          </View>

          <View className="items-center px-6">
            <View className="min-h-9 flex-row items-center rounded-full border border-border bg-card px-4 py-1.5">
              {status ?? <View className="size-2 rounded-full bg-muted-foreground" />}
            </View>
          </View>

          <View className="flex-1 items-center justify-center px-8">{transcript}</View>

          <View className="mb-8 w-full">
            <VoiceVisualizerStage height={220} testID="chat-voice-waveform" />
          </View>

          <View className="flex-row items-center justify-center gap-7">
            <TactilePressable
              accessibilityLabel={cancelLabel}
              accessibilityRole="button"
              contentClassName="size-13 items-center justify-center rounded-full border border-border bg-card"
              onPress={() => {
                haptics.light();
                onCancel();
              }}
              testID="chat-composer-dictation-cancel"
            >
              <Glyph icon={XIcon} size="control" />
            </TactilePressable>

            <TactilePressable
              accessibilityLabel={finishLabel}
              accessibilityRole="button"
              contentClassName="size-16 items-center justify-center rounded-full bg-foreground shadow-md"
              disabled={phase === 'starting' || phase === 'finishing'}
              onPress={() => {
                haptics.light();
                onFinish();
              }}
              testID="chat-voice-finish"
            >
              {phase === 'finishing' ? (
                <Spinner
                  color={typeof glyphColor === 'string' ? glyphColor : undefined}
                  size="sm"
                  testID="chat-voice-transcribing"
                />
              ) : (
                <Glyph icon={CheckIcon} size="action" tone="inverse" />
              )}
            </TactilePressable>
          </View>
        </VoiceVisualizerRoot>
      </View>
    </Modal>
  );
}
