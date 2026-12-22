import { useMemo } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { useResolveClassNames, useUniwind } from 'uniwind';

import {
  ACTIVE_LIQUID_BACKDROP_ID,
  LiquidGlassSurfaceView,
  liquidMaterialCapabilities,
} from '../../../../../../modules/liquid-material';
import {
  useIsInsideLiquidBackdropTarget,
  useLiquidBackdropId,
} from '../../../utils/liquid-backdrop-context';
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

const MATERIAL_SPECS: Record<
  SurfaceMaterial,
  {
    blurRadius: number;
    refractionStrength: number;
    specularOpacity: { dark: number; light: number };
    tintOpacity: { dark: number; light: number };
  }
> = {
  clear: {
    blurRadius: 6,
    refractionStrength: 0.52,
    specularOpacity: { dark: 0.42, light: 0.64 },
    tintOpacity: { dark: 0.14, light: 0.2 },
  },
  frosted: {
    blurRadius: 11,
    refractionStrength: 0.35,
    specularOpacity: { dark: 0.3, light: 0.5 },
    tintOpacity: { dark: 0.36, light: 0.48 },
  },
  tinted: {
    blurRadius: 20,
    refractionStrength: 0.16,
    specularOpacity: { dark: 0.24, light: 0.42 },
    tintOpacity: { dark: 0.68, light: 0.74 },
  },
};

type AndroidLiquidGlassSurfaceFrameProps = Pick<
  SurfaceFrameProps,
  | 'children'
  | 'cornerRadius'
  | 'interactive'
  | 'material'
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
  cornerRadius,
  interactive,
  material = 'frosted',
  style,
  testID,
  tintClassName,
  tintColor,
}: AndroidLiquidGlassSurfaceFrameProps) {
  const { theme } = useUniwind();
  const isDark = theme === 'dark';
  const spec = MATERIAL_SPECS[material];
  const { backgroundColor: resolvedTint } = useResolveClassNames(
    tintClassName ?? (material === 'tinted' ? 'bg-popover' : 'bg-card'),
  );
  const { backgroundColor: resolvedSpecular } = useResolveClassNames('bg-constant-white');
  const shape = getShapeStyle(cornerRadius);
  // The native view draws the sampled pixels over its background. Keep the theme fill
  // underneath while a window has no host or its first recording is still pending.
  const frameStyle = useMemo(
    () => [shape, { backgroundColor: resolvedTint }, style],
    [shape, resolvedTint, style],
  );
  const NativeGlassSurface = LiquidGlassSurfaceView!;

  return (
    <NativeGlassSurface
      backdropId={backdropId}
      blurRadius={spec.blurRadius}
      cornerRadius={cornerRadius}
      interactive={interactive}
      isDark={isDark}
      materialVariant={material}
      refractionStrength={spec.refractionStrength}
      specularColor={typeof resolvedSpecular === 'string' ? resolvedSpecular : undefined}
      specularOpacity={isDark ? spec.specularOpacity.dark : spec.specularOpacity.light}
      style={frameStyle}
      testID={testID}
      tintColor={tintColor ?? (typeof resolvedTint === 'string' ? resolvedTint : undefined)}
      tintOpacity={isDark ? spec.tintOpacity.dark : spec.tintOpacity.light}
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

// On Android API 31+, floating surfaces inside a `ProgressiveBlur.Scope` (or opting into
// `backdropSampling="active"` outside a `ProgressiveBlur.Target` for cross-window overlays)
// render through GPU `LiquidGlassSurfaceView` sampling the backing `RenderNode`.
// Outside a backdrop scope (or on API < 31 / older dev clients), renders the plain semantic view
// without resolving extra theme hooks.
export function SurfaceFrame({
  backdropSampling = 'scoped',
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
  const scopedBackdropId = useLiquidBackdropId();
  const isInsideTarget = useIsInsideLiquidBackdropTarget();
  const effectiveBackdropId =
    scopedBackdropId ??
    (backdropSampling === 'active' && !isInsideTarget ? ACTIVE_LIQUID_BACKDROP_ID : undefined);

  if (
    effectiveBackdropId !== undefined &&
    LiquidGlassSurfaceView !== null &&
    liquidMaterialCapabilities.supportsAndroidGpuMaterial
  ) {
    return (
      <AndroidLiquidGlassSurfaceFrame
        backdropId={effectiveBackdropId}
        cornerRadius={cornerRadius}
        interactive={interactive}
        material={material}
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
