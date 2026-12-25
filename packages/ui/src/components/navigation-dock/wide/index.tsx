import type { LucideIconComponent } from '@cherrystudio/app-icons';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptics } from '../../../haptics';
import { dockMetrics } from '../../../layout/dock-metrics';
import { useThemeColor } from '../../../utils/use-theme-color';
import { TactilePressable } from '../../tactile-pressable';
import type { NavigationDockItem } from '../types';

type WideDockProps<Id extends string> = {
  value: Id | undefined;
  onValueChange: (id: Id) => void;
  items: readonly Omit<NavigationDockItem<Id>, 'state'>[];
  children: ReactNode;
};

export function WideDock<Id extends string>({
  value,
  onValueChange,
  items,
  children,
}: WideDockProps<Id>) {
  const outerInsets = useSafeAreaInsets();
  const [foregroundColor, mutedForegroundColor] = useThemeColor(['foreground', 'muted-foreground']);
  return (
    <View
      accessibilityRole="tablist"
      className="bg-background border-sidebar-border h-full shrink-0 items-center justify-between border-r"
      style={{
        paddingBottom: Math.max(outerInsets.bottom, 14),
        paddingLeft: outerInsets.left,
        paddingTop: outerInsets.top + 10,
        width: outerInsets.left + dockMetrics.WIDE_RAIL_WIDTH,
      }}
      testID="wide-nav-rail"
    >
      <ScrollView
        alwaysBounceVertical={false}
        className="w-full flex-1"
        contentContainerClassName="items-center gap-1.5 pb-2"
        showsVerticalScrollIndicator={false}
      >
        {items.map(({ value: dest, accessibilityLabel, renderIcon }) => {
          const isActive = value === dest;
          return (
            <TactilePressable
              key={dest}
              accessibilityLabel={accessibilityLabel}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              className={`h-10 w-10 items-center justify-center rounded-xl active:bg-secondary ${
                isActive ? 'bg-secondary-active' : ''
              }`}
              onPress={() => {
                if (!isActive) {
                  haptics.selection();
                }
                onValueChange(dest);
              }}
              testID={`wide-rail-tab-${dest}`}
            >
              {renderIcon({
                color: isActive ? foregroundColor : mutedForegroundColor,
                filled: isActive,
                size: 22,
              })}
            </TactilePressable>
          );
        })}
      </ScrollView>

      <View className="shrink-0 items-center gap-2.5 pt-2">{children}</View>
    </View>
  );
}

type RailActionProps = {
  accessibilityLabel: string;
  icon: LucideIconComponent;
  selected?: boolean;
  testID?: string;
  onPress: () => void;
};

export function RailAction({
  accessibilityLabel,
  icon: Icon,
  selected,
  onPress,
  testID,
}: RailActionProps) {
  const [foregroundColor, mutedForegroundColor] = useThemeColor(['foreground', 'muted-foreground']);
  return (
    <TactilePressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={selected === undefined ? undefined : { selected }}
      className={`h-10 w-10 items-center justify-center rounded-full active:opacity-80 ${selected ? 'bg-secondary-active border-border-selected border' : ''}`}
      onPress={() => {
        if (selected === false) haptics.selection();
        onPress();
      }}
      testID={testID}
    >
      <Icon color={selected ? foregroundColor : mutedForegroundColor} size={20} />
    </TactilePressable>
  );
}
