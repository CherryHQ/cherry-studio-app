import { requireOptionalNativeModule } from 'expo';

type NativeFileMedia = {
  videoInfo?(
    uri: string,
  ): Promise<{ duration: number; width: number; height: number; hasAudio?: number }>;
  composeVideo?(input: string, output: string): Promise<void>;
  cancelVideo?(output: string): Promise<void>;
  render(input: string, output: string): Promise<void>;
};

export const fileMedia = requireOptionalNativeModule<NativeFileMedia>('FileMedia');
