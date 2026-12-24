import { type PropsWithChildren, useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { ContentStack } from '../../../layout/content-stack';
import {
  useFullScreenLayerProgress,
  useIsFullScreenLayerPresented,
} from '../../../layout/full-screen-layer';
import { useComposerExpansion } from '../../composer/components/composer-expansion';
import { useTranscriptClip } from '../use-reader-clip';

export function AnswerTranscript({ active, children }: PropsWithChildren<{ active: boolean }>) {
  // The region grows over the composer while an answer is open; the transcript keeps its size so
  // nothing under the layer moves.
  const [transcriptHeight, setTranscriptHeight] = useState<number>();
  const fixedTranscriptHeight = active ? transcriptHeight : undefined;
  const composerInset = useComposerExpansion()?.meta.contentInset;
  const hasFullScreenLayer = Boolean(useFullScreenLayerProgress());
  const isFullScreenLayerPresented = useIsFullScreenLayerPresented();
  // Clip only while the elevated workspace sits above the composer. Releasing the layer clears
  // the clip a frame before `onClosed` frees the inner viewport, avoiding a transient shrink.
  const clippedTranscriptHeight =
    fixedTranscriptHeight && (!hasFullScreenLayer || isFullScreenLayerPresented)
      ? fixedTranscriptHeight
      : undefined;

  const transcriptClipStyle = useTranscriptClip(clippedTranscriptHeight, composerInset);
  return (
    // Only measure the unclipped workspace to keep the resting baseline on later opens.
    <ContentStack
      accessibilityElementsHidden={active}
      size="fill"
      importantForAccessibility={active ? 'no-hide-descendants' : 'auto'}
      onLayout={(event) => {
        if (!active) setTranscriptHeight(event.nativeEvent.layout.height);
      }}
    >
      <Animated.View
        className={clippedTranscriptHeight ? 'flex-1 overflow-hidden' : 'flex-1'}
        style={transcriptClipStyle}
      >
        {/* Clipping must not resize the list's viewport or move the card it returns to. */}
        <View
          className={fixedTranscriptHeight ? undefined : 'flex-1'}
          style={fixedTranscriptHeight ? { height: fixedTranscriptHeight } : undefined}
        >
          {children}
        </View>
      </Animated.View>
    </ContentStack>
  );
}
