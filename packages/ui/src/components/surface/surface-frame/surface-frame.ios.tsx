import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useMemo } from 'react';
import { View, type ViewStyle } from 'react-native';

import type { SurfaceFrameProps } from './surface-frame.types';

const supportsGlass = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
const shapeCache = new Map<number, Readonly<Pick<ViewStyle, 'borderRadius' | 'overflow'>>>();

function getShapeStyle(cornerRadius: number) {
  let cached = shapeCache.get(cornerRadius);
  if (!cached) {
    cached = { borderRadius: cornerRadius, overflow: 'hidden' } as const;
    shapeCache.set(cornerRadius, cached);
  }
  return cached;
}

export function SurfaceFrame({
  children,
  className,
  cornerRadius,
  interactive,
  style,
  testID,
  tintColor,
}: SurfaceFrameProps) {
  const shape = getShapeStyle(cornerRadius);
  const frameStyle = useMemo(() => (style ? [shape, style] : shape), [shape, style]);

  if (supportsGlass) {
    return (
      <GlassView
        glassEffectStyle="regular"
        isInteractive={interactive}
        style={frameStyle}
        testID={testID}
        tintColor={tintColor}
      >
        {children}
      </GlassView>
    );
  }

  return (
    <View className={className} style={frameStyle} testID={testID}>
      {children}
    </View>
  );
}
