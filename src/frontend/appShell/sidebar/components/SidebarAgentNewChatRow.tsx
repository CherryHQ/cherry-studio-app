import { cn } from '@cherrystudio/ui/utils';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { Pressable } from 'react-native-gesture-handler';

import NewConversationIcon from '../../icons/NewConversationIcon';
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
    <Pressable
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
          <NewConversationIcon
            accessible={false}
            className="size-4 shrink-0 text-muted-foreground"
          />
          <Text className="min-w-0 flex-1 text-base text-muted-foreground" numberOfLines={1}>
            {label}
          </Text>
        </SidebarRowContent>
      )}
    </Pressable>
  );
}
