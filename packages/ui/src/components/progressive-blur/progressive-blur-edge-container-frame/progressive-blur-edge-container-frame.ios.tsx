import { StyleSheet, View } from 'react-native';

import {
  LiquidScrollEdgeEffectView,
  liquidMaterialCapabilities,
} from '../../../../../../modules/liquid-material';
import type { ProgressiveBlurEdgeContainerFrameProps } from './progressive-blur-edge-container-frame.types';

/**
 * iOS 26+ official `UIScrollEdgeElementContainerInteraction` wrapper.
 *
 * Wraps floating controls that sit over a scrolling `ProgressiveBlur.Target` outside a
 * `UINavigationBar` (such as `SidebarHeader` or `ShareSheet` format controls) so UIKit draws
 * Apple's native progressive variable blur directly on the underlying `UIScrollView`.
 */
export function ProgressiveBlurEdgeContainerFrame({
  backdropId,
  children,
  className,
  edge,
  effectStyle = 'soft',
  enabled = true,
  style,
  testID,
}: ProgressiveBlurEdgeContainerFrameProps) {
  if (
    LiquidScrollEdgeEffectView !== null &&
    liquidMaterialCapabilities.supportsNativeScrollEdgeEffects
  ) {
    const NativeEdgeContainer = LiquidScrollEdgeEffectView;
    return (
      <NativeEdgeContainer
        backdropId={backdropId}
        edge={edge}
        effectStyle={effectStyle}
        enabled={enabled}
        style={style}
        testID={testID}
      >
        {className ? (
          <View className={className} pointerEvents="box-none" style={styles.fill}>
            {children}
          </View>
        ) : (
          children
        )}
      </NativeEdgeContainer>
    );
  }

  return (
    <View className={className} pointerEvents="box-none" style={style} testID={testID}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
