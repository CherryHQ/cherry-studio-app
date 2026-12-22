import { useCallback } from 'react';
import { useSharedValue } from 'react-native-reanimated';

/** Update the live microphone indicator without rerendering the input on each sample. */
export function useRecordingLevel() {
  const level = useSharedValue(0);
  const updateLevel = useCallback((sample: number) => level.set(sample), [level]);
  return { level, updateLevel };
}
