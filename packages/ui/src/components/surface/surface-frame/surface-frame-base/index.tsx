import { useMemo } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';

import type { SurfaceFrameProps } from '../surface-frame.types';

const shapeCache = new Map<number, Readonly<Pick<ViewStyle, 'borderRadius' | 'overflow'>>>();

export function getShapeStyle(cornerRadius: number) {
  let cached = shapeCache.get(cornerRadius);
  if (!cached) {
    cached = { borderRadius: cornerRadius, overflow: 'hidden' } as const;
    shapeCache.set(cornerRadius, cached);
  }
  return cached;
}

export function FallbackSurfaceFrame({
  children,
  className,
  cornerRadius,
  fallbackOverlayClassName,
  style,
  testID,
}: Pick<
  SurfaceFrameProps,
  'children' | 'className' | 'cornerRadius' | 'fallbackOverlayClassName' | 'style' | 'testID'
>) {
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
