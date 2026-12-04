import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useMemo } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import { useUniwind } from 'uniwind';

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

function GlassSurfaceFrame({
  children,
  frameStyle,
  interactive,
  testID,
  tintColor,
}: Pick<SurfaceFrameProps, 'children' | 'interactive' | 'testID' | 'tintColor'> & {
  frameStyle: StyleProp<ViewStyle>;
}) {
  const { theme } = useUniwind();

  return (
    <GlassView
      colorScheme={theme === 'dark' ? 'dark' : theme === 'light' ? 'light' : 'auto'}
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
      <GlassSurfaceFrame
        frameStyle={frameStyle}
        interactive={interactive}
        testID={testID}
        tintColor={tintColor}
      >
        {children}
      </GlassSurfaceFrame>
    );
  }

  return (
    <View className={className} style={frameStyle} testID={testID}>
      {children}
    </View>
  );
}
