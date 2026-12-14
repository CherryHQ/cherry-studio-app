import type { LucideIconProps } from '@cherrystudio/app-icons';
import { cn } from '@cherrystudio/ui/utils';
import type { ComponentType } from 'react';
import { Text, View } from 'react-native';

import { SidebarPressable } from './SidebarPressable';

type SidebarNavRowProps = {
  icon: ComponentType<LucideIconProps>;
  label: string;
  onPress: () => void;
  testID: string;
  disabled?: boolean;
  /** The page filling the content region, or the files open beside chat. */
  isSelected?: boolean;
};

export function SidebarNavRow({
  icon: Icon,
  label,
  onPress,
  testID,
  disabled,
  isSelected,
}: SidebarNavRowProps) {
  return (
    <SidebarPressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected: isSelected }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      {({ pressed }) => (
        <View
          className={cn(
            'mx-2 flex-row items-center gap-4 rounded-xl px-3 py-2.5',
            isSelected && 'bg-secondary/70',
            pressed && 'bg-sidebar-accent',
          )}
        >
          <Icon className="size-4.5 text-sidebar-foreground" strokeWidth={1.6} />
          <Text className={cn('text-base text-sidebar-foreground', isSelected && 'font-medium')}>
            {label}
          </Text>
        </View>
      )}
    </SidebarPressable>
  );
}
