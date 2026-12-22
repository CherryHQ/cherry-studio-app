import NewConversationIcon from '@cherrystudio/app-icons/icons/new-conversation';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Typography } from '../typography';
import { DrawerPressable } from './pressable';
import { DrawerRow } from './row';

export type DrawerActionProps = {
  accessibilityLabel: string;
  disabled?: boolean;
  label: string;
  leading?: ReactNode;
  onPress: () => void;
  testID?: string;
};

/**
 * Pure sidebar action row for starting a new conversation under an expanded group.
 * Callers own source dispatch, drawer navigation, and horizontal list gutters.
 */
export function DrawerAction({
  accessibilityLabel,
  disabled = false,
  label,
  leading,
  onPress,
  testID,
}: DrawerActionProps) {
  return (
    <DrawerPressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      {({ pressed }) => (
        <DrawerRow pressed={pressed} disabled={disabled} leading={leading}>
          <Typography.Body fit="remaining" tone="muted" numberOfLines={1}>
            {label}
          </Typography.Body>
          <View className="w-5 shrink-0 items-center">
            <NewConversationIcon accessible={false} className="size-4 text-muted-foreground" />
          </View>
        </DrawerRow>
      )}
    </DrawerPressable>
  );
}
