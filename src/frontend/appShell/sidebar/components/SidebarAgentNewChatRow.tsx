import { Typography } from '@cherrystudio/ui/components';
import { cn } from '@cherrystudio/ui/utils';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import NewConversationIcon from '../../icons/NewConversationIcon';
import { SidebarPressable } from './SidebarPressable';
import { SidebarRowContent } from './SidebarRowContent';

export type SidebarAgentNewChatRowProps = {
  accessibilityLabel: string;
  disabled?: boolean;
  label: string;
  leading?: ReactNode;
  onPress: () => void;
  testID?: string;
};

/**
 * Pure sidebar action row for starting a new conversation under an expanded Agent group.
 * Callers own source dispatch, drawer navigation, and horizontal list gutters.
 */
export function SidebarAgentNewChatRow({
  accessibilityLabel,
  disabled = false,
  label,
  leading,
  onPress,
  testID,
}: SidebarAgentNewChatRowProps) {
  return (
    <SidebarPressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      {({ pressed }) => (
        <SidebarRowContent
          className={cn('w-full', pressed && 'bg-sidebar-accent', disabled && 'opacity-40')}
          leading={leading}
        >
          <Typography.Body fit="remaining" tone="muted" numberOfLines={1}>
            {label}
          </Typography.Body>
          <View className="w-5 shrink-0 items-center">
            <NewConversationIcon accessible={false} className="size-4 text-muted-foreground" />
          </View>
        </SidebarRowContent>
      )}
    </SidebarPressable>
  );
}
