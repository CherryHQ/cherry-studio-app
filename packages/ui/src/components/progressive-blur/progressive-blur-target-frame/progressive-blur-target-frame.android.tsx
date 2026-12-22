import { StyleSheet, View } from 'react-native';

import {
  LiquidBackdropHostView,
  liquidMaterialCapabilities,
} from '../../../../../../modules/liquid-material';
import type { ProgressiveBlurTargetFrameProps } from './progressive-blur-target-frame.types';

/**
 * Android GPU backdrop host: records this scrolling subtree once per dirty frame into a single
 * hardware `RenderNode` DisplayList shared by sibling `ProgressiveBlur` and `Surface` overlays.
 */
export function ProgressiveBlurTargetFrame({
  backdropId,
  children,
  className,
  style,
  testID,
}: ProgressiveBlurTargetFrameProps) {
  const innerClassName = className ? `flex-1 ${className}` : 'flex-1';

  if (
    backdropId &&
    LiquidBackdropHostView !== null &&
    liquidMaterialCapabilities.supportsAndroidGpuMaterial
  ) {
    const NativeHost = LiquidBackdropHostView;
    return (
      <NativeHost backdropId={backdropId} style={styles.host} testID={testID}>
        <View className={innerClassName} style={style}>
          {children}
        </View>
      </NativeHost>
    );
  }

  return (
    <View className={innerClassName} style={style} testID={testID}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1 },
});
