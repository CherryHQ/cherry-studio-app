import { View } from 'react-native';

import type { ProgressiveBlurTargetFrameProps } from './progressive-blur-target-frame.types';

export function ProgressiveBlurTargetFrame({
  children,
  className,
  style,
  testID,
}: ProgressiveBlurTargetFrameProps) {
  return (
    <View className={className ? `flex-1 ${className}` : 'flex-1'} style={style} testID={testID}>
      {children}
    </View>
  );
}
