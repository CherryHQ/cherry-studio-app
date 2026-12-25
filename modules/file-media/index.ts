import { requireOptionalNativeModule } from 'expo';

type NativeFileMedia = { render(input: string, output: string): Promise<void> };

export const fileMedia = requireOptionalNativeModule<NativeFileMedia>('FileMedia');
