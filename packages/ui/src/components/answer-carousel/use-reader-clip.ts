import {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
} from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import type { AnswerFrame } from './frame';

const UNCLIPPED_MAX_HEIGHT = '100%' as const;

export function useTranscriptClip(
  clippedTranscriptHeight: number | undefined,
  composerInset: SharedValue<number> | undefined,
) {
  // The elevated workspace also contains the transcript's background. Clip it above the composer
  // so shrinking the answer reveals the input before the layer's closing spring has finished.
  // Return a concrete value when unclipped: Reanimated drops `undefined` keys across JSI
  // (`JSIDynamic.cpp`), leaving the last numeric `maxHeight` stuck in native updates and
  // `settledStyle` after closing.
  return useAnimatedStyle(() => ({
    maxHeight: clippedTranscriptHeight
      ? Math.max(0, clippedTranscriptHeight - (composerInset?.get() ?? 0))
      : UNCLIPPED_MAX_HEIGHT,
  }));
}

export function useReaderClip(
  origin: SharedValue<AnswerFrame | null>,
  progress: SharedValue<number>,
  width: number,
  height: number,
) {
  const { borderRadius } = useResolveClassNames('rounded-2xl');
  const cardRadius = typeof borderRadius === 'number' ? borderRadius : 0;
  const frameStyle = useAnimatedStyle(() => {
    const from = origin.get();
    const value = progress.get();
    const start = from ?? { height, width, left: 0, top: 0 };
    return {
      borderRadius: from ? interpolate(value, [0, 1], [cardRadius, 0], Extrapolation.CLAMP) : 0,
      height: interpolate(value, [0, 1], [start.height, height], Extrapolation.CLAMP),
      transform: [
        { translateX: interpolate(value, [0, 1], [start.left, 0], Extrapolation.CLAMP) },
        { translateY: interpolate(value, [0, 1], [start.top, 0], Extrapolation.CLAMP) },
      ],
      // Blends with the card it leaves and lands on, so the card's own text shows through.
      opacity: from ? interpolate(value, [0, 0.3], [0, 1], Extrapolation.CLAMP) : value,
      width: interpolate(value, [0, 1], [start.width, width], Extrapolation.CLAMP),
    };
  });
  const contentStyle = useAnimatedStyle(() => ({
    opacity: origin.get() ? interpolate(progress.get(), [0.2, 1], [0, 1], Extrapolation.CLAMP) : 1,
  }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));

  return { frameStyle, contentStyle, scrimStyle };
}
