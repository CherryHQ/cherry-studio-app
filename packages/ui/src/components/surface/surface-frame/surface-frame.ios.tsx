import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useMemo } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { useResolveClassNames, useUniwind } from 'uniwind';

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

type GlassSurfaceFrameProps = Pick<
  SurfaceFrameProps,
  'children' | 'cornerRadius' | 'interactive' | 'style' | 'testID' | 'tintColor'
>;

function GlassSurfaceFrame({
  children,
  cornerRadius,
  interactive,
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

export function SurfaceFrame({
  children,
  className,
  cornerRadius,
  fallbackOverlayClassName,
  interactive,
  style,
  testID,
  tintClassName,
  tintColor,
}: SurfaceFrameProps) {
  if (supportsGlass) {
    const glassProps = { children, cornerRadius, interactive, style, testID };
    return tintClassName !== undefined && tintColor === undefined ? (
      <TintedGlassSurfaceFrame {...glassProps} tintClassName={tintClassName} />
    ) : (
      <GlassSurfaceFrame {...glassProps} tintColor={tintColor} />
    );
  }

  const {
    alignContent,
    alignItems,
    columnGap,
    flexDirection,
    flexWrap,
    gap,
    justifyContent,
    overflow: _overflow,
    rowGap,
    ...geometry
  } = StyleSheet.flatten(style) ?? {};
  const outerStyle: ViewStyle = { borderRadius: cornerRadius, ...geometry };
  const innerClipStyle: ViewStyle = {
    alignContent,
    alignItems,
    borderCurve: geometry.borderCurve,
    borderRadius: outerStyle.borderRadius,
    columnGap,
    flexDirection,
    flexGrow: 1,
    flexShrink: 1,
    flexWrap,
    gap,
    justifyContent,
    overflow: 'hidden',
    rowGap,
  };

  return (
    <View className={className} style={outerStyle} testID={testID}>
      <View style={innerClipStyle}>
        {fallbackOverlayClassName ? (
          <View
            className={fallbackOverlayClassName}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {children}
      </View>
    </View>
  );
}
