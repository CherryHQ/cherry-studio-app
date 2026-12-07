import { useResolveClassNames } from 'uniwind';

import { SurfaceFrame } from './surface-frame/surface-frame';
import type { SurfaceProps, SurfaceShape, SurfaceTone } from './surface.types';

const toneClassNames: Record<SurfaceTone, string> = {
  chrome: 'bg-card/95 border border-border',
  default: 'bg-card',
  popover: 'border border-border-subtle bg-popover shadow-md',
  'sidebar-accent': 'bg-sidebar-accent',
  'sidebar-primary': 'bg-sidebar-primary',
};

const shapeSpecs: Record<SurfaceShape, { className: string; cornerRadius: number }> = {
  card: { className: 'rounded-3xl', cornerRadius: 24 },
  circle: { className: 'rounded-full', cornerRadius: 9999 },
  pill: { className: 'rounded-full', cornerRadius: 9999 },
  rounded: { className: 'rounded-2xl', cornerRadius: 16 },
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
  const toneStyle = useResolveClassNames(toneClassName);
  const tintColor =
    tone !== 'chrome' && tone !== 'popover' && typeof toneStyle.backgroundColor === 'string'
      ? toneStyle.backgroundColor
      : undefined;
  const shapeSpec = shapeSpecs[shape];
  const resolvedClassName = className
    ? `${toneClassName} ${shapeSpec.className} ${className}`
    : `${toneClassName} ${shapeSpec.className}`;

  return (
    <SurfaceFrame
      className={resolvedClassName}
      cornerRadius={shapeSpec.cornerRadius}
      interactive={interactive}
      style={style}
      testID={testID}
      tintColor={tintColor}
    >
      {children}
    </SurfaceFrame>
  );
}
