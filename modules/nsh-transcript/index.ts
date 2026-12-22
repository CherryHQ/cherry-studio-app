import { requireNativeView } from 'expo';
import Constants from 'expo-constants';
import type { ReactNode } from 'react';
import type { NativeSyntheticEvent, StyleProp, ViewStyle } from 'react-native';

export { createTranscriptChannel } from './channel';
export { parseTranscriptEvent } from './protocol';
export type {
  TranscriptAppearance,
  TranscriptRow,
  TranscriptToolbar,
  TranscriptAction,
  TranscriptLabels,
} from './protocol';

type NativeTranscriptProps = {
  children?: ReactNode;
  packet: string;
  style: StyleProp<ViewStyle>;
  testID?: string;
  onTranscript: (event: NativeSyntheticEvent<{ data: string }>) => void;
  onFailure: () => void;
};

// The build profile that links the native view also exposes its setting.
const enabled = Constants.expoConfig?.extra?.includeNshTranscript;
export const NativeTranscript = enabled
  ? requireNativeView<NativeTranscriptProps>('NshTranscript', 'NshTranscriptView')
  : null;

type NativeMessageProps = {
  messageId: string;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
};
export const NativeMessage = enabled
  ? requireNativeView<NativeMessageProps>('NshTranscript', 'NshMessageView')
  : null;
