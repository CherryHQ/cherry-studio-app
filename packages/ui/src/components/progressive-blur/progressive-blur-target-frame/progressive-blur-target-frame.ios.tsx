import { StyleSheet, View } from 'react-native';

import {
  LiquidBackdropHostView,
  liquidMaterialCapabilities,
} from '../../../../../../modules/liquid-material';
import type { ProgressiveBlurTargetFrameProps } from './progressive-blur-target-frame.types';

/**
 * iOS backdrop host: locates the primary vertical `UIScrollView` in its subtree, registers it
 * under `backdropId` for sibling `ProgressiveBlur.EdgeContainer` overlays, and optionally binds
 * it to the hosting `UIViewController`'s top edge for native iOS 26 `UINavigationBar` variable blur.
 */
export function ProgressiveBlurTargetFrame({
  backdropId,
  children,
  className,
  navigationBarTopEdge,
  style,
  testID,
}: ProgressiveBlurTargetFrameProps) {
  const innerClassName = className ? `flex-1 ${className}` : 'flex-1';

  if (
    backdropId &&
    LiquidBackdropHostView !== null &&
    liquidMaterialCapabilities.supportsNativeScrollEdgeEffects
  ) {
    const NativeHost = LiquidBackdropHostView;
    return (
      <NativeHost
        backdropId={backdropId}
        navigationBarTopEdge={navigationBarTopEdge}
        style={styles.host}
        testID={testID}
      >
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
