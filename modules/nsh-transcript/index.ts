import {
  requireNativeModule,
  requireNativeView,
  type SharedObject,
  useReleasingSharedObject,
} from 'expo';
import Constants from 'expo-constants';
import type { NativeSyntheticEvent, StyleProp, ViewStyle } from 'react-native';

export { createTranscriptChannel } from './channel';
export { parseTranscriptEvent } from './protocol';
export type { TranscriptRow, TranscriptAppearance, TranscriptPart } from './protocol';
export type NativeTranscriptSession = InstanceType<SharedObject>;

type NativeTranscriptProps = {
  session: NativeTranscriptSession;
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

export function useNativeTranscriptSession(enabled: boolean, revision: number) {
  return useReleasingSharedObject(() => {
    const { TranscriptSession } = requireNativeModule<{ TranscriptSession: SharedObject }>(
      'NshTranscript',
    );
    return new TranscriptSession();
  }, [enabled, revision]);
}
