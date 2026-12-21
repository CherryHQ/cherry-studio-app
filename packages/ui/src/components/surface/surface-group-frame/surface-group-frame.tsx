import { View } from 'react-native';

import type { SurfaceGroupFrameProps } from './surface-group-frame.types';

/** Non-iOS fallback container for grouped floating surfaces. */
export function SurfaceGroupFrame({
  children,
  className,
  pointerEvents,
  style,
  testID,
}: SurfaceGroupFrameProps) {
  return (
    <View className={className} pointerEvents={pointerEvents} style={style} testID={testID}>
      {children}
    </View>
  );
}
