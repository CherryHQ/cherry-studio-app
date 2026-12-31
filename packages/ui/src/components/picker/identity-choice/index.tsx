import CheckIcon from '@cherrystudio/app-icons/icons/check';
import SquarePenIcon from '@cherrystudio/app-icons/icons/square-pen';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

export type IdentityChoiceProps = {
  accessibilityLabel: string;
  description?: string;
  edit?: { accessibilityLabel: string; onPress: () => void };
  label: string;
  marks?: ReactNode;
  onPress: () => void;
  renderAvatar: (size: number) => ReactNode;
  selected: boolean;
};

/** Editing and choosing are independent targets. Never nest the edit action inside the radio. */
export function IdentityChoice({
  accessibilityLabel,
  description,
  edit,
  label,
  marks,
  onPress,
  renderAvatar,
  selected,
}: IdentityChoiceProps) {
  return (
    <View className="min-w-0 flex-row items-center gap-2">
      <TactilePressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="radio"
        accessibilityState={{ checked: selected }}
        className="min-w-0 flex-1 rounded-xl border-continuous active:bg-secondary-active"
        contentClassName="flex-row items-center gap-3 py-1"
        onPress={onPress}
      >
        {renderAvatar(36)}
        <ContentStack gap="detail" size="remaining">
          <View className="min-w-0 flex-row items-center gap-1.5">
            <Text
              className="min-w-0 shrink font-semibold text-base text-foreground"
              numberOfLines={1}
            >
              {label}
            </Text>
            {marks}
          </View>
          {description ? (
            <Typography.Caption numberOfLines={1}>{description}</Typography.Caption>
          ) : null}
        </ContentStack>
        {selected ? <CheckIcon className="size-5 shrink-0 text-foreground" /> : null}
      </TactilePressable>
      {edit ? (
        <TactilePressable
          accessibilityLabel={edit.accessibilityLabel}
          accessibilityRole="button"
          className="size-10 shrink-0 items-center justify-center rounded-full active:bg-secondary"
          hitSlop={4}
          onPress={edit.onPress}
        >
          <SquarePenIcon className="size-5 text-muted-foreground" />
        </TactilePressable>
      ) : null}
    </View>
  );
}
