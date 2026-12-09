import CheckIcon from '@cherrystudio/app-icons/icons/check';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Spinner, VoiceVisualizer } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { useVisualThemeAmbientPause } from '@cherrystudio/ui/visual-theme-contract';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';

import {
  useComposerDraftSelector,
  useComposerPresentationActions,
} from '@/frontend/components/Composer';

import { DictationStatus } from './DictationStatus';
import type { DictationState } from './useDictation';

function selectDraft(draft: string) {
  return draft;
}

/** Isolated leaf subscriber so live speech captions never re-render `VoiceVisualizer` or buttons. */
function DictationTranscript() {
  const transcript = useComposerDraftSelector(selectDraft);

  return (
    <View className="flex-1 items-center justify-center px-8">
      {transcript.length > 0 ? (
        <Text
          className="text-center font-medium text-2xl leading-9 text-foreground"
          numberOfLines={6}
          testID="chat-voice-transcript"
        >
          {transcript}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Full-screen standalone voice dictation overlay. Owns live audio ribbons, elapsed recording
 * status, and recognized transcript independently from the composer; on completion, the recognized
 * text lands cleanly in the composer draft.
 */
export function DictationVoiceOverlay({
  level,
  onCancel,
  onStop,
  state,
}: {
  level: SharedValue<number>;
  onCancel: () => void;
  onStop: () => void;
  state: Exclude<DictationState, 'idle'>;
}) {
  useVisualThemeAmbientPause(true);

  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { dismissInput } = useComposerPresentationActions();
  const hasDismissedRef = useRef(false);
  const glyphColor = useResolveClassNames('text-background').color;

  const handleModalShow = () => {
    if (hasDismissedRef.current) return;
    hasDismissedRef.current = true;
    dismissInput();
  };

  return (
    <Modal
      animationType="fade"
      hardwareAccelerated
      navigationBarTranslucent
      onRequestClose={onCancel}
      onShow={handleModalShow}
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
        <VoiceVisualizer phase={state} rawLevel={level}>
          <View pointerEvents="none" style={styles.backdropLayer}>
            <VoiceVisualizer.Backdrop height={340} testID="chat-voice-backdrop" />
          </View>

          <View className="items-center px-6">
            <View className="min-h-9 flex-row items-center rounded-full border border-border bg-card px-4 py-1.5">
              {state === 'listening' || state === 'finishing' ? (
                <DictationStatus state={state} />
              ) : (
                <View className="size-2 rounded-full bg-muted-foreground" />
              )}
            </View>
          </View>

          <DictationTranscript />

          <View className="mb-8 w-full">
            <VoiceVisualizer.Stage height={220} testID="chat-voice-waveform" />
          </View>

          <View className="flex-row items-center justify-center gap-7">
            <Pressable
              accessibilityLabel={t('voice.dictation.cancel')}
              accessibilityRole="button"
              className="size-[52px] items-center justify-center rounded-full border border-border bg-card active:opacity-80"
              onPress={() => {
                haptics.light();
                onCancel();
              }}
              testID="chat-composer-dictation-cancel"
            >
              <XIcon className="size-5 text-foreground" />
            </Pressable>

            <Pressable
              accessibilityLabel={t('voice.dictation.stop')}
              accessibilityRole="button"
              className="size-16 items-center justify-center rounded-full bg-foreground shadow-md active:opacity-90"
              disabled={state === 'starting' || state === 'finishing'}
              onPress={() => {
                haptics.light();
                onStop();
              }}
              testID="chat-voice-finish"
            >
              {state === 'finishing' ? (
                <Spinner
                  color={typeof glyphColor === 'string' ? glyphColor : undefined}
                  size="sm"
                  testID="chat-voice-transcribing"
                />
              ) : (
                <CheckIcon className="size-6 text-background" />
              )}
            </Pressable>
          </View>
        </VoiceVisualizer>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdropLayer: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
  },
});
