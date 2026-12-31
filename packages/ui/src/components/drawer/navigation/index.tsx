import type { LucideIconProps } from '@cherrystudio/app-icons';
import type { ComponentType } from 'react';
import { Text, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { cn } from '../../../utils/cn';
import { pressSurface } from '../../../utils/press-surface';
import { DrawerPressable } from '../pressable';

type DrawerNavigationProps = {
  progress: SharedValue<number>;
  icon: ComponentType<LucideIconProps>;
  label: string;
  onPress: () => void;
  testID: string;
  disabled?: boolean;
  /** The page filling the content region, or the files open beside chat. */
  isSelected?: boolean;
};

export function DrawerNavigation({
  progress,
  icon: Icon,
  label,
  onPress,
  testID,
  disabled,
  isSelected,
}: DrawerNavigationProps) {
  const style = useAnimatedStyle(() => ({ opacity: 1 - progress.get() * 0.45 }));
  return (
    <Animated.View style={style}>
      <DrawerPressable
        accessibilityRole="button"
        accessibilityState={{ disabled, selected: isSelected }}
        disabled={disabled}
        onPress={onPress}
        testID={testID}
      >
        {({ pressed }) => (
          <View className={pressSurface.list.itemInsetClassName}>
            <View
              className={cn(
                'flex-row items-center gap-4 px-3 py-2',
                pressSurface.list.itemRadiusClassName,
                isSelected && 'bg-secondary/70',
                pressed && 'bg-sidebar-accent',
              )}
              collapsable={false}
            >
              <Icon className="size-4.5 text-sidebar-foreground" strokeWidth={1.6} />
              <Text
                className={cn('text-base text-sidebar-foreground', isSelected && 'font-medium')}
              >
                {label}
              </Text>
            </View>
          </View>
        )}
      </DrawerPressable>
    </Animated.View>
  );
}
