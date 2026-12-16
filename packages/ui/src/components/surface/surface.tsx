import { cn } from '../../utils';
import { SurfaceFrame } from './surface-frame/surface-frame';
import type { SurfaceProps, SurfaceShape, SurfaceTone } from './surface.types';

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

export function Surface({
  children,
  className,
  interactive,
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
      className={resolvedClassName}
      cornerRadius={shapeSpec.cornerRadius}
      fallbackOverlayClassName={tone === 'popover' ? 'dark:bg-secondary' : undefined}
      interactive={interactive}
      style={style}
      testID={testID}
      tintClassName={tone !== 'chrome' && tone !== 'popover' ? toneClassName : undefined}
    >
      {children}
    </SurfaceFrame>
  );
}
