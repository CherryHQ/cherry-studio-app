import type { ReactNode } from 'react';
import { Pressable, Text, View, type ViewProps } from 'react-native';

import { ContentStack, Inline } from '../../layout/content-stack';
import { SelectionIndicator } from '../selection-indicator';
import { Typography } from '../typography';

export type CompactRowProps = Pick<
  ViewProps,
  'accessibilityActions' | 'onAccessibilityAction' | 'accessibilityHint'
> & {
  accessibilityLabel: string;
  avatar: ReactNode;
  badges?: ReactNode;
  children?: ReactNode;
  disabled?: boolean;
  endMark?: ReactNode;
  label: string;
  onPress?: () => void;
  statusLabel?: string;
  struck?: boolean;
  selection?: {
    recyclingKey: string;
    isDisabled?: boolean;
    isSelected: boolean;
    onToggle: () => void;
  };
};

/** Browsing separates a primary button and trailing control. In selection mode the whole row is a checkbox. */
export function CompactRow({
  accessibilityLabel,
  accessibilityActions,
  onAccessibilityAction,
  accessibilityHint,
  avatar,
  badges,
  children,
  disabled = false,
  endMark,
  label,
  onPress,
  selection,
  statusLabel,
  struck,
}: CompactRowProps) {
  const rowClassName =
    onPress && !selection
      ? 'min-h-11 flex-row items-center gap-3 px-4'
      : selection
        ? 'flex-row items-center gap-3 px-4 py-2 min-h-11'
        : 'flex-row items-center gap-3 px-4 py-2';
  const content = (
    <>
      {avatar}
      <ContentStack size="remaining">
        <Text
          className={
            struck ? 'text-base text-foreground line-through' : 'text-base text-foreground'
          }
          numberOfLines={1}
        >
          {label}
        </Text>
        {statusLabel ? <Typography.Caption tone="subtle">{statusLabel}</Typography.Caption> : null}
      </ContentStack>

      {badges ? <Inline gap="tight">{badges}</Inline> : null}
      {endMark ? <View className="max-w-[45%] shrink-0">{endMark}</View> : null}
    </>
  );
  if (!selection && onPress) {
    return (
      <View className={rowClassName}>
        <Pressable
          accessibilityHint={accessibilityHint}
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="button"
          disabled={disabled}
          accessibilityState={{ disabled }}
          accessibilityActions={accessibilityActions}
          onAccessibilityAction={onAccessibilityAction}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-3 py-1 active:opacity-60"
          onPress={onPress}
        >
          {content}
        </Pressable>
        {children}
      </View>
    );
  }

  if (!selection) {
    return (
      <View
        accessibilityLabel={children ? undefined : accessibilityLabel}
        accessible={!children}
        className={rowClassName}
      >
        {content}
        {children}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selection.isSelected, disabled: selection.isDisabled }}
      className={`${rowClassName} active:bg-foreground/5`}
      disabled={selection.isDisabled}
      onPress={selection.onToggle}
    >
      <SelectionIndicator
        disabled={selection.isDisabled}
        recyclingKey={selection.recyclingKey}
        selected={selection.isSelected}
      />
      {content}
      {children}
    </Pressable>
  );
}
