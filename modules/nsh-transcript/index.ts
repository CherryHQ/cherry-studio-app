import { requireNativeView } from 'expo';
import Constants from 'expo-constants';
import type { NativeSyntheticEvent, StyleProp, ViewStyle } from 'react-native';

export { createTranscriptChannel } from './channel';
export { parseTranscriptEvent } from './protocol';
export type {
  TranscriptAppearance,
  TranscriptRow,
  TranscriptAction,
  TranscriptLabels,
} from './protocol';

type NativeTranscriptProps = {
  packet: string;
  style: StyleProp<ViewStyle>;
  testID?: string;
  onTranscript: (event: NativeSyntheticEvent<{ data: string }>) => void;
  onFailure: () => void;
};

// The build profile that links the native view also exposes its setting.
export const NativeTranscript = Constants.expoConfig?.extra?.includeNshTranscript
  ? requireNativeView<NativeTranscriptProps>('NshTranscript')
  : null;
