import { View } from 'react-native';

import type { ProgressiveBlurEdgeContainerFrameProps } from './progressive-blur-edge-container-frame.types';

export function ProgressiveBlurEdgeContainerFrame({
  children,
  className,
  style,
  testID,
}: ProgressiveBlurEdgeContainerFrameProps) {
  return (
    <View className={className} pointerEvents="box-none" style={style} testID={testID}>
      {children}
    </View>
  );
}
