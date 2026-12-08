import { useMemo } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';

import type { SurfaceFrameProps } from './surface-frame.types';

const shapeCache = new Map<number, Readonly<Pick<ViewStyle, 'borderRadius' | 'overflow'>>>();

function getShapeStyle(cornerRadius: number) {
  let cached = shapeCache.get(cornerRadius);
  if (!cached) {
    cached = { borderRadius: cornerRadius, overflow: 'hidden' } as const;
    shapeCache.set(cornerRadius, cached);
  }
  return cached;
}

// No Liquid Glass outside iOS 26+, so this never imports expo-glass-effect —
// keeping it out of the Android bundle entirely.
export function SurfaceFrame({
  children,
  className,
  cornerRadius,
  fallbackOverlayClassName,
  style,
  testID,
}: SurfaceFrameProps) {
  const shape = getShapeStyle(cornerRadius);
  const frameStyle = useMemo(() => (style ? [shape, style] : shape), [shape, style]);

  return (
    <View className={className} style={frameStyle} testID={testID}>
      {fallbackOverlayClassName ? (
        <View
          className={fallbackOverlayClassName}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {children}
    </View>
  );
}
