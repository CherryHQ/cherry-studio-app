import { type ComponentProps, useMemo } from 'react';
import { View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { cn } from '../../utils';
import { SurfaceFrame } from '../surface/surface-frame/surface-frame';

const DEFAULT_MENU_RADIUS = 32;
const elevatedContentStyle = { flexShrink: 1, maxHeight: '100%' } as const;

/**
 * Floating menu material: official interactive-free Liquid Glass on iOS 26+
 * when elevated, falling back to an opaque popover card. Shadow stays outside
 * the clipping boundary.
 */
export function MenuSurface({
  children,
  className = 'bg-popover',
  contentStyle,
  elevated = true,
  style,
  tintClassName,
}: {
  children: ComponentProps<typeof View>['children'];
  className?: string;
  contentStyle?: ComponentProps<typeof View>['style'];
  elevated?: boolean;
  style?: ComponentProps<typeof View>['style'];
  tintClassName?: string;
}) {
  const { borderRadius } = useResolveClassNames('rounded-4xl');
  const cornerRadius = typeof borderRadius === 'number' ? borderRadius : DEFAULT_MENU_RADIUS;
  const resolvedContentStyle = useMemo(
    () => (contentStyle ? [elevatedContentStyle, contentStyle] : elevatedContentStyle),
    [contentStyle],
  );

  if (!elevated) {
    return (
      <View className={cn('rounded-4xl', className)} style={style}>
        <View className="max-h-full shrink overflow-hidden rounded-4xl" style={contentStyle}>
          {children}
        </View>
      </View>
    );
  }

  return (
    <View
      className="rounded-4xl shadow-2xl shadow-constant-black/15 dark:shadow-constant-black/60"
      style={style}
    >
      <SurfaceFrame
        backdropSampling="active"
        className={cn('max-h-full shrink rounded-4xl', className) ?? ''}
        cornerRadius={cornerRadius}
        fallbackOverlayClassName="dark:bg-secondary"
        style={resolvedContentStyle}
        tintClassName={tintClassName}
        tintColor={undefined}
      >
        {children}
      </SurfaceFrame>
    </View>
  );
}
