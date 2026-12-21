import type { ComponentProps, ReactNode } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { ScrollView } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import { pressSurface } from '../../utils/press-surface';
import { menuRestingScale, menuSlideDistance } from './menu-motion';
import { MenuSurface } from './menu-surface';

export function useMenuPanelRadius() {
  const { borderRadius } = useResolveClassNames('rounded-4xl');
  return typeof borderRadius === 'number' ? borderRadius : pressSurface.menu.outerRadiusPx;
}

/** Shared surface and content motion; the trigger owner positions and clips it. */
export function MenuPanel({
  children,
  contentStyle,
  elevated = true,
  isOpen,
  maxHeight,
  onLayout,
  progress,
  slideDirection = 1,
  surfaceClassName = 'bg-popover',
  testID,
}: {
  children: ReactNode;
  contentStyle?: ComponentProps<typeof Animated.View>['style'];
  elevated?: boolean;
  isOpen: boolean;
  maxHeight?: number;
  onLayout: (event: LayoutChangeEvent) => void;
  progress: SharedValue<number>;
  slideDirection?: 1 | -1;
  surfaceClassName?: string;
  testID?: string;
}) {
  const panelStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { translateX: menuSlideDistance * slideDirection * (1 - progress.value) },
      { scale: menuRestingScale + (1 - menuRestingScale) * progress.value },
    ],
  }));

  return (
    <MenuSurface
      className={surfaceClassName}
      contentStyle={fillStyle}
      elevated={elevated}
      style={fillStyle}
    >
      <Animated.View
        accessibilityElementsHidden={!isOpen}
        importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'}
        onLayout={onLayout}
        pointerEvents={isOpen ? 'auto' : 'none'}
        style={[contentStyle, maxHeight === undefined ? undefined : { maxHeight }, panelStyle]}
        testID={testID}
      >
        <ScrollView
          className="shrink"
          contentContainerClassName={`gap-0.5 ${pressSurface.menu.containerPaddingClassName}`}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </Animated.View>
    </MenuSurface>
  );
}

const fillStyle = { height: '100%', width: '100%' } as const;
