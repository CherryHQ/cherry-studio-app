import { cn } from '../../utils';
import { SurfaceFrame } from './surface-frame/surface-frame';
import { SurfaceGroupFrame } from './surface-group-frame/surface-group-frame';
import type {
  SurfaceGroupProps,
  SurfaceMaterial,
  SurfaceProps,
  SurfaceShape,
  SurfaceTone,
} from './surface.types';

const popoverToneSpec = {
  className: 'border border-border-subtle bg-popover shadow-md',
  fallbackOverlayClassName: 'dark:bg-secondary',
  tintedFallbackClassName: 'bg-popover',
} as const;

const toneSpecs: Record<
  SurfaceTone,
  {
    className: string;
    fallbackOverlayClassName?: string;
    tintClassName?: string;
    tintedFallbackClassName: string;
  }
> = {
  chrome: { className: 'bg-card/95 border border-border', tintedFallbackClassName: 'bg-card' },
  default: { className: 'bg-card', tintClassName: 'bg-card', tintedFallbackClassName: 'bg-card' },
  popover: popoverToneSpec,
  'popover-tinted': { ...popoverToneSpec, tintClassName: 'bg-popover' },
};

const continuousBorderStyle = { borderCurve: 'continuous' } as const;

// Native glass and clipping need the 8px radius scale from design-tokens/scripts/build-native-css.ts.
const shapeSpecs: Record<
  SurfaceShape,
  { className: string; cornerRadius: number; continuous?: boolean }
> = {
  card: { className: 'rounded-3xl border-continuous', cornerRadius: 17.6, continuous: true },
  circle: { className: 'rounded-full', cornerRadius: 9999 },
  pill: { className: 'rounded-full', cornerRadius: 9999 },
  rounded: { className: 'rounded-2xl border-continuous', cornerRadius: 14.4, continuous: true },
};

function SurfaceRoot({
  backdropSampling = 'scoped',
  children,
  className,
  interactive,
  material,
  shape = 'rounded',
  style,
  testID,
  tone = 'default',
}: SurfaceProps) {
  const toneSpec = toneSpecs[tone];
  const shapeSpec = shapeSpecs[shape];
  const effectiveMaterial: SurfaceMaterial =
    material ?? (tone === 'popover-tinted' ? 'tinted' : 'frosted');
  const resolvedTintClassName =
    effectiveMaterial === 'clear'
      ? undefined
      : effectiveMaterial === 'tinted'
        ? (toneSpec.tintClassName ?? toneSpec.tintedFallbackClassName)
        : toneSpec.tintClassName;
  const resolvedClassName = cn(toneSpec.className, shapeSpec.className, className);
  const resolvedStyle = shapeSpec.continuous
    ? style
      ? [continuousBorderStyle, style]
      : continuousBorderStyle
    : style;

  return (
    <SurfaceFrame
      backdropSampling={backdropSampling}
      className={resolvedClassName}
      cornerRadius={shapeSpec.cornerRadius}
      fallbackOverlayClassName={toneSpec.fallbackOverlayClassName}
      interactive={interactive}
      material={effectiveMaterial}
      style={resolvedStyle}
      testID={testID}
      tintClassName={resolvedTintClassName}
    >
      {children}
    </SurfaceFrame>
  );
}

function SurfaceGroup({
  children,
  className,
  pointerEvents,
  spacing,
  style,
  testID,
}: SurfaceGroupProps) {
  return (
    <SurfaceGroupFrame
      className={className}
      pointerEvents={pointerEvents}
      spacing={spacing}
      style={style}
      testID={testID}
    >
      {children}
    </SurfaceGroupFrame>
  );
}

export const Surface = Object.assign(SurfaceRoot, {
  Group: SurfaceGroup,
});

export type {
  SurfaceBackdropSampling,
  SurfaceGroupProps,
  SurfaceMaterial,
  SurfaceProps,
  SurfaceShape,
  SurfaceTone,
} from './surface.types';
