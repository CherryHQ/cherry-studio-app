import { type ComponentProps, useMemo } from 'react';
import { View } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import { cn } from '../../../utils';
import { GestureTouchBarrier } from '../../../utils/gesture-touch-barrier';
import { pressSurface } from '../../../utils/press-surface';
import { SurfaceFrame } from '../../surface/surface-frame/surface-frame';
import type { SurfaceMaterial } from '../../surface/surface.types';

const elevatedContentStyle = {
  borderCurve: 'continuous',
  flexShrink: 1,
  maxHeight: '100%',
} as const;

export function useMenuSurfaceRadius() {
  const { borderRadius } = useResolveClassNames('rounded-4xl');
  return typeof borderRadius === 'number' ? borderRadius : pressSurface.menu.outerRadiusPx;
}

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
  material = 'tinted',
  style,
  tintClassName,
}: {
  children: ComponentProps<typeof View>['children'];
  className?: string;
  contentStyle?: ComponentProps<typeof View>['style'];
  elevated?: boolean;
  material?: SurfaceMaterial;
  style?: ComponentProps<typeof View>['style'];
  tintClassName?: string;
}) {
  const cornerRadius = useMenuSurfaceRadius();
  const resolvedContentStyle = useMemo(
    () => (contentStyle ? [elevatedContentStyle, contentStyle] : elevatedContentStyle),
    [contentStyle],
  );

  if (!elevated) {
    return (
      <GestureTouchBarrier>
        <View className={cn(pressSurface.menu.outerRadiusClassName, className)} style={style}>
          <View
            className={cn(
              'max-h-full shrink overflow-hidden',
              pressSurface.menu.outerRadiusClassName,
            )}
            style={contentStyle}
          >
            {children}
          </View>
        </View>
      </GestureTouchBarrier>
    );
  }

  return (
    <GestureTouchBarrier>
      <View
        className={cn(
          pressSurface.menu.outerRadiusClassName,
          'shadow-2xl shadow-constant-black/15 dark:shadow-constant-black/60',
        )}
        style={style}
      >
        <SurfaceFrame
          backdropSampling="active"
          className={
            cn('max-h-full shrink', pressSurface.menu.outerRadiusClassName, className) ?? ''
          }
          cornerRadius={cornerRadius}
          fallbackOverlayClassName="dark:bg-secondary"
          material={material}
          style={resolvedContentStyle}
          tintClassName={tintClassName}
          tintColor={undefined}
        >
          {children}
        </SurfaceFrame>
      </View>
    </GestureTouchBarrier>
  );
}
