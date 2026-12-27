import { requireOptionalNativeModule } from 'expo';
import { lazy, Suspense } from 'react';
import { View } from 'react-native';

import type { VideoPreviewProps } from './types';
export type { VideoPreviewProps } from './types';

const NativePlayer = lazy(() =>
  import('./native-player').then(({ NativePlayer }) => ({ default: NativePlayer })),
);

/** The native package eagerly loads its module. Keep older development clients usable. */
export function VideoPreview({ uri, ...props }: VideoPreviewProps) {
  const segment = props.segment;
  const playable =
    uri?.startsWith('file:///') &&
    (!segment ||
      (Number.isFinite(segment.inMs) &&
        Number.isFinite(segment.outMs) &&
        segment.inMs >= 0 &&
        segment.outMs > segment.inMs));
  if (!uri || !playable || !requireOptionalNativeModule('ExpoVideo')) return props.fallback;
  const key = segment
    ? [uri, segment.id, segment.inMs, segment.outMs, segment.muted].join(':')
    : uri;

  return (
    <View
      className="aspect-video w-full overflow-hidden rounded-xl bg-constant-black"
      testID={props.testID}
    >
      <Suspense fallback={null}>
        <NativePlayer {...props} uri={uri} key={key} />
      </Suspense>
    </View>
  );
}
