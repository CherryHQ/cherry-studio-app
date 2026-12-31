import { Surface } from '@ui/components/surface';
import { Typography } from '@ui/components/typography';
import { useThemeColor } from '@ui/utils/use-theme-color';
import { useEffect } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import type { DockIcon, NavDragPosition } from '../types';
import { withDockTiming } from '../use-dock-visibility';

const PILL_WIDTH = 156;

type DockDragProps = {
  position: NavDragPosition;
  hidden: boolean;
  label: string;
  renderIcon: DockIcon;
};

export function DockDrag({ position, hidden, label, renderIcon }: DockDragProps) {
  const { width: windowWidth } = useWindowDimensions();
  const foregroundColor = useThemeColor('foreground');

  const maxLeft = Math.max(12, windowWidth - PILL_WIDTH - 12);

  const pillOpacity = useSharedValue(1);
  const pillScale = useSharedValue(1.03);
  useEffect(() => {
    pillOpacity.set(withDockTiming(hidden ? 0 : 1));
    pillScale.set(withDockTiming(hidden ? 0.7 : 1.03));
  }, [pillOpacity, pillScale, hidden]);

  const pillAnimatedStyle = useAnimatedStyle(() => {
    const left = Math.max(12, Math.min(maxLeft, position.x.get() - 78));
    const top = Math.max(56, position.y.get() - 76);
    return {
      opacity: pillOpacity.get(),
      transform: [{ translateX: left }, { translateY: top }, { scale: pillScale.get() }],
    };
  });

  return (
    <View className="absolute inset-0 z-50" pointerEvents="none" testID="floating-drag-overlay">
      <Animated.View style={[{ left: 0, position: 'absolute', top: 0 }, pillAnimatedStyle]}>
        <Surface interactive shape="pill">
          <View className="flex-row items-center gap-2 py-1.5 pr-3.5 pl-1.5">
            <View className="bg-secondary-active h-8 w-8 items-center justify-center rounded-full">
              {renderIcon({ color: foregroundColor, filled: true, size: 17 })}
            </View>
            <Typography.Compact emphasis="strong">{label}</Typography.Compact>
          </View>
        </Surface>
      </Animated.View>
    </View>
  );
}
