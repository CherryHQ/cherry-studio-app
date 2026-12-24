import { GlassView } from 'expo-glass-effect';
import { useMemo } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { useResolveClassNames, useUniwind } from 'uniwind';

import { supportsLiquidGlass } from '../../../materials/glass-capability';
import { useLiveReducedTransparency } from '../../../transparency-preferences';
import type { SurfaceMaterial } from '../surface.types';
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

type GlassSurfaceFrameProps = Pick<
  SurfaceFrameProps,
  'children' | 'cornerRadius' | 'interactive' | 'material' | 'style' | 'testID' | 'tintColor'
>;

function resolveGlassEffectStyle(material: SurfaceMaterial | undefined): 'clear' | 'regular' {
  return material === 'clear' ? 'clear' : 'regular';
}

function GlassSurfaceFrame({
  children,
  cornerRadius,
  interactive,
  material,
  style,
  testID,
  tintColor,
}: GlassSurfaceFrameProps) {
  const { theme } = useUniwind();
  const shape = getShapeStyle(cornerRadius);
  const frameStyle = useMemo(() => (style ? [shape, style] : shape), [shape, style]);

  return (
    <GlassView
      colorScheme={theme === 'dark' ? 'dark' : theme === 'light' ? 'light' : 'auto'}
      glassEffectStyle={resolveGlassEffectStyle(material)}
      isInteractive={interactive}
      style={frameStyle}
      testID={testID}
      tintColor={tintColor}
    >
      {children}
    </GlassView>
  );
}

function TintedGlassSurfaceFrame({
  tintClassName,
  ...props
}: Omit<GlassSurfaceFrameProps, 'tintColor'> & { tintClassName: string }) {
  const { backgroundColor } = useResolveClassNames(tintClassName);
  return (
    <GlassSurfaceFrame
      {...props}
      tintColor={typeof backgroundColor === 'string' ? backgroundColor : undefined}
    />
  );
}

function FallbackSurfaceFrame({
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

export function SurfaceFrame({
  children,
  className,
  cornerRadius,
  fallbackOverlayClassName,
  interactive,
  material,
  style,
  testID,
  tintClassName,
  tintColor,
}: SurfaceFrameProps) {
  const reducedTransparency = useLiveReducedTransparency();
  if (supportsLiquidGlass() && !reducedTransparency) {
    const glassProps = { children, cornerRadius, interactive, material, style, testID };
    return tintClassName !== undefined && tintColor === undefined ? (
      <TintedGlassSurfaceFrame {...glassProps} tintClassName={tintClassName} />
    ) : (
      <GlassSurfaceFrame {...glassProps} tintColor={tintColor} />
    );
  }

  return (
    <FallbackSurfaceFrame
      className={className}
      cornerRadius={cornerRadius}
      fallbackOverlayClassName={fallbackOverlayClassName}
      style={style}
      testID={testID}
    >
      {children}
    </FallbackSurfaceFrame>
  );
}
