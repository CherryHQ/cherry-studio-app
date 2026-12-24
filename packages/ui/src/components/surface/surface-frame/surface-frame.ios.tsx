import { GlassView } from 'expo-glass-effect';
import { useMemo } from 'react';
import { useResolveClassNames, useUniwind } from 'uniwind';

import { supportsLiquidGlass } from '../../../materials/glass-capability';
import { useLiveReducedTransparency } from '../../../transparency-preferences';
import type { SurfaceMaterial } from '../surface.types';
import { FallbackSurfaceFrame, getShapeStyle } from './surface-frame-base';
import type { SurfaceFrameProps } from './surface-frame.types';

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
