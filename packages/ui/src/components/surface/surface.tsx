import { cn } from '../../utils';
import { SurfaceFrame } from './surface-frame/surface-frame';
import type { SurfaceProps, SurfaceShape, SurfaceTone } from './surface.types';

const popoverToneSpec = {
  className: 'border border-border-subtle bg-popover shadow-md',
  fallbackOverlayClassName: 'dark:bg-secondary',
} as const;

const toneSpecs: Record<
  SurfaceTone,
  { className: string; fallbackOverlayClassName?: string; tintClassName?: string }
> = {
  chrome: { className: 'bg-card/95 border border-border' },
  default: { className: 'bg-card', tintClassName: 'bg-card' },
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

export function Surface({
  children,
  className,
  interactive,
  shape = 'rounded',
  style,
  testID,
  tone = 'default',
}: SurfaceProps) {
  const toneSpec = toneSpecs[tone];
  const shapeSpec = shapeSpecs[shape];
  const resolvedClassName = cn(toneSpec.className, shapeSpec.className, className);
  const resolvedStyle = shapeSpec.continuous
    ? style
      ? [continuousBorderStyle, style]
      : continuousBorderStyle
    : style;

  return (
    <SurfaceFrame
      className={resolvedClassName}
      cornerRadius={shapeSpec.cornerRadius}
      fallbackOverlayClassName={toneSpec.fallbackOverlayClassName}
      interactive={interactive}
      style={resolvedStyle}
      testID={testID}
      tintClassName={toneSpec.tintClassName}
    >
      {children}
    </SurfaceFrame>
  );
}
