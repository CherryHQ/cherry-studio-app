import { useMemo } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { useResolveClassNames, useUniwind } from 'uniwind';

import {
  LiquidGlassSurfaceView,
  liquidMaterialCapabilities,
} from '../../../../../../modules/liquid-material';
import { useLiveReducedTransparency } from '../../../transparency-preferences';
import { useLiquidBackdropId } from '../../../utils/liquid-backdrop-context';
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

type AndroidLiquidGlassSurfaceFrameProps = Pick<
  SurfaceFrameProps,
  | 'children'
  | 'className'
  | 'cornerRadius'
  | 'fallbackOverlayClassName'
  | 'style'
  | 'testID'
  | 'tintClassName'
  | 'tintColor'
> & {
  backdropId: string;
};

function AndroidLiquidGlassSurfaceFrame({
  backdropId,
  children,
  className,
  cornerRadius,
  fallbackOverlayClassName,
  style,
  testID,
  tintClassName,
  tintColor,
}: AndroidLiquidGlassSurfaceFrameProps) {
  const { theme } = useUniwind();
  const isDark = theme === 'dark';
  const reducedTransparency = useLiveReducedTransparency();
  const { backgroundColor: resolvedTint } = useResolveClassNames(tintClassName ?? 'bg-card');
  const { backgroundColor: resolvedSpecular } = useResolveClassNames('bg-constant-white');
  const shape = getShapeStyle(cornerRadius);
  const frameStyle = useMemo(() => (style ? [shape, style] : shape), [shape, style]);
  const NativeGlassSurface = LiquidGlassSurfaceView!;

  if (reducedTransparency) {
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

  return (
    <NativeGlassSurface
      backdropId={backdropId}
      blurRadius={11}
      cornerRadius={cornerRadius}
      isDark={isDark}
      refractionStrength={0.35}
      specularColor={typeof resolvedSpecular === 'string' ? resolvedSpecular : undefined}
      specularOpacity={isDark ? 0.3 : 0.5}
      style={frameStyle}
      testID={testID}
      tintColor={tintColor ?? (typeof resolvedTint === 'string' ? resolvedTint : undefined)}
      tintOpacity={isDark ? 0.36 : 0.48}
    >
      {children}
    </NativeGlassSurface>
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

// On Android API 31+, floating surfaces inside a `ProgressiveBlur.Scope` automatically render
// through GPU `LiquidGlassSurfaceView` sampling the sibling `ProgressiveBlur.Target` `RenderNode`.
// Outside a backdrop scope (or on API < 31 / older dev clients), renders the plain semantic view
// without resolving extra theme hooks.
export function SurfaceFrame({
  children,
  className,
  cornerRadius,
  fallbackOverlayClassName,
  style,
  testID,
  tintClassName,
  tintColor,
}: SurfaceFrameProps) {
  const backdropId = useLiquidBackdropId();

  if (
    backdropId !== undefined &&
    LiquidGlassSurfaceView !== null &&
    liquidMaterialCapabilities.supportsAndroidGpuMaterial
  ) {
    return (
      <AndroidLiquidGlassSurfaceFrame
        backdropId={backdropId}
        className={className}
        cornerRadius={cornerRadius}
        fallbackOverlayClassName={fallbackOverlayClassName}
        style={style}
        testID={testID}
        tintClassName={tintClassName}
        tintColor={tintColor}
      >
        {children}
      </AndroidLiquidGlassSurfaceFrame>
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
