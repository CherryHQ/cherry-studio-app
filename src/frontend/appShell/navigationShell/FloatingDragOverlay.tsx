import { Surface, Typography } from '@cherrystudio/ui/components';
import { duration, easing } from '@cherrystudio/ui/motion';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowDimensions, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { getNavTitleKey, resolveDockDragPreview } from './dockTabs';
import { NavIcon } from './NavIcon';
import {
  type NavDragPosition,
  type NavDragState,
  useNavigationShellInteraction,
  useNavigationShellLayout,
} from './state';

const PILL_WIDTH = 156;

/** Floating glass pill that tracks above the finger and hands off smoothly when entering the dock. */
export function FloatingDragOverlay() {
  const { dragPosition, dragState } = useNavigationShellInteraction();
  if (!dragState) return null;
  return <FloatingDragOverlayContent dragPosition={dragPosition} dragState={dragState} />;
}

function FloatingDragOverlayContent({
  dragPosition,
  dragState,
}: {
  dragPosition: NavDragPosition;
  dragState: NavDragState;
}) {
  const { t } = useTranslation();
  const { width: windowWidth } = useWindowDimensions();
  const { pinnedTabs } = useNavigationShellLayout();
  const foregroundColor = useThemeColor('foreground');

  const preview = useMemo(
    () => resolveDockDragPreview(pinnedTabs, dragState),
    [dragState, pinnedTabs],
  );

  const shouldHideForDockPreview = dragState.overDock && preview.canDrop && !dragState.draggingOut;
  const maxLeft = Math.max(12, windowWidth - PILL_WIDTH - 12);

  const pillOpacity = useSharedValue(1);
  const pillScale = useSharedValue(1.03);
  useEffect(() => {
    const config = {
      duration: duration.fast,
      easing: easing.settle,
      reduceMotion: ReduceMotion.System,
    };
    pillOpacity.set(withTiming(shouldHideForDockPreview ? 0 : 1, config));
    pillScale.set(withTiming(shouldHideForDockPreview ? 0.7 : 1.03, config));
  }, [pillOpacity, pillScale, shouldHideForDockPreview]);

  const pillAnimatedStyle = useAnimatedStyle(() => {
    const left = Math.max(12, Math.min(maxLeft, dragPosition.x.get() - 78));
    const top = Math.max(56, dragPosition.y.get() - 76);
    return {
      opacity: pillOpacity.get(),
      transform: [{ translateX: left }, { translateY: top }, { scale: pillScale.get() }],
    };
  });

  const label = t(getNavTitleKey(dragState.id));

  return (
    <View className="absolute inset-0 z-50" pointerEvents="none" testID="floating-drag-overlay">
      <Animated.View style={[{ left: 0, position: 'absolute', top: 0 }, pillAnimatedStyle]}>
        <Surface interactive shape="pill">
          <View className="flex-row items-center gap-2 py-1.5 pr-3.5 pl-1.5">
            <View className="bg-secondary-active h-8 w-8 items-center justify-center rounded-full">
              <NavIcon color={foregroundColor} filled id={dragState.id} size={17} />
            </View>
            <Typography.Compact emphasis="strong">{label}</Typography.Compact>
          </View>
        </Surface>
      </Animated.View>
    </View>
  );
}
