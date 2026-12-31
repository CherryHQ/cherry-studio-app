import { requireOptionalNativeModule } from 'expo';

type NativeFileMedia = {
  videoInfo?(uri: string): Promise<{ duration: number; width: number; height: number }>;
  render(input: string, output: string): Promise<void>;
};

export const fileMedia = requireOptionalNativeModule<NativeFileMedia>('FileMedia');
