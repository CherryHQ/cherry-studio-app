import { cn } from '../../utils';
import { SurfaceFrame } from './surface-frame/surface-frame';
import { SurfaceGroupFrame } from './surface-group-frame/surface-group-frame';
import type { SurfaceGroupProps, SurfaceProps, SurfaceShape, SurfaceTone } from './surface.types';

const toneClassNames: Record<SurfaceTone, string> = {
  chrome: 'bg-card/95 border border-border',
  default: 'bg-card',
  popover: 'border border-border-subtle bg-popover shadow-md',
};

// Native glass and clipping need the 8px radius scale from design-tokens/scripts/build-native-css.ts.
const shapeSpecs: Record<SurfaceShape, { className: string; cornerRadius: number }> = {
  card: { className: 'rounded-3xl border-continuous', cornerRadius: 17.6 },
  circle: { className: 'rounded-full', cornerRadius: 9999 },
  pill: { className: 'rounded-full', cornerRadius: 9999 },
  rounded: { className: 'rounded-2xl border-continuous', cornerRadius: 14.4 },
};

function SurfaceRoot({
  backdropSampling = 'scoped',
  children,
  className,
  interactive,
  material = 'frosted',
  shape = 'rounded',
  style,
  testID,
  tone = 'default',
}: SurfaceProps) {
  const toneClassName = toneClassNames[tone];
  const shapeSpec = shapeSpecs[shape];
  const resolvedClassName = cn(toneClassName, shapeSpec.className, className);

  return (
    <SurfaceFrame
      backdropSampling={backdropSampling}
      className={resolvedClassName}
      cornerRadius={shapeSpec.cornerRadius}
      fallbackOverlayClassName={tone === 'popover' ? 'dark:bg-secondary' : undefined}
      interactive={interactive}
      material={material}
      style={style}
      testID={testID}
      tintClassName={
        material === 'tinted' || (tone !== 'chrome' && tone !== 'popover')
          ? toneClassName
          : undefined
      }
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
