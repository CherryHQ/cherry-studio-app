import type { ComponentProps, ReactNode } from 'react';
import { View } from 'react-native';
import { Pressable } from 'react-native-gesture-handler';
import { useResolveClassNames } from 'uniwind';

import { drawerMetrics } from '../../../layout/drawer-metrics';
import { layoutSpacing } from '../../../layout/spacing';
import { cn } from '../../../utils/cn';
import { pressSurface } from '../../../utils/press-surface';

const { dockHeight, headerRowHeight } = drawerMetrics;
const variants = {
  row: { className: '' },
  branch: { className: 'min-h-11 w-11 items-center justify-center' },
  group: {
    className: 'min-h-12 w-11 items-center justify-center py-0.5',
    insetHighlight: true,
  },
  selection: { className: 'min-h-11 max-w-[60%] justify-center' },
  header: {
    className: 'items-center justify-center',
    style: { height: headerRowHeight, width: headerRowHeight },
  },
  dock: {
    className: 'items-center justify-center',
    style: { height: dockHeight, width: dockHeight },
  },
  dockAction: {
    className: 'min-h-11 android:min-h-12 flex-row items-center justify-center gap-1 px-2.5',
  },
  dockSegment: { className: 'min-w-11 android:min-w-12 shrink' },
  cancel: {
    className: 'items-center justify-center',
    style: { height: dockHeight, paddingHorizontal: layoutSpacing.sheetGutter },
  },
};
type DrawerPressableProps = Omit<ComponentProps<typeof Pressable>, 'style' | 'className'> & {
  variant?: keyof typeof variants;
  /** The disabled glyph or spinner already communicates availability. */
  keepContrast?: boolean;
};

/** Keep sidebar taps in the drawer pan's gesture arena so a drag cancels the tap. */
export function DrawerPressable({
  children,
  variant = 'row',
  disabled,
  keepContrast,
  ...props
}: DrawerPressableProps) {
  // Gesture Handler needs resolved styles. Render-function rows own their own feedback.
  const recipe = variants[variant];
  const renderRow = typeof children === 'function';
  const usesInsetHighlight = 'insetHighlight' in recipe && !renderRow;
  const baseStyle = useResolveClassNames(recipe.className);
  const pressedStyle = useResolveClassNames(renderRow || usesInsetHighlight ? '' : 'opacity-60');
  const disabledOpacity = keepContrast || renderRow ? 1 : 0.4;
  return (
    <Pressable
      hitSlop={variant === 'header' || variant === 'selection' ? 4 : undefined}
      {...props}
      disabled={disabled}
      style={({ pressed }) => [
        baseStyle,
        'style' in recipe ? recipe.style : undefined,
        disabled ? { opacity: disabledOpacity } : pressed && pressedStyle,
      ]}
    >
      {usesInsetHighlight
        ? ({ pressed }) => (
            <View
              className={cn(
                'min-h-11 w-full items-center justify-center',
                pressSurface.list.itemRadiusClassName,
                pressed && 'bg-sidebar-accent',
              )}
              collapsable={false}
            >
              {children as ReactNode}
            </View>
          )
        : children}
    </Pressable>
  );
}
