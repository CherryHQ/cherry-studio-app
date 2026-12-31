import { SelectionIndicator } from '@ui/components/selection-indicator';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { cn } from '@ui/utils/cn';
import { pressSurface } from '@ui/utils/press-surface';
import type { ReactNode } from 'react';
import { Pressable, Text, View, type ViewProps } from 'react-native';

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
  /** Quiet monospace technical identifier shown on the second line with middle truncation. */
  identifier?: string;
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

/**
 * Two-tier catalog row: primary label + badges/endMark on line 1, optional status/monospace
 * identifier + trailing control on line 2. In selection mode the whole row is one checkbox.
 */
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
  identifier,
  label,
  onPress,
  selection,
  statusLabel,
  struck,
}: CompactRowProps) {
  const hasSecondLine = Boolean(identifier || statusLabel || children);
  const rowHeightClassName = hasSecondLine ? 'min-h-14' : 'min-h-12';

  const line1Content = (
    <>
      <Text
        className={cn(
          'min-w-0 flex-1 text-base font-medium text-foreground',
          struck && 'line-through',
        )}
        ellipsizeMode="middle"
        numberOfLines={1}
      >
        {label}
      </Text>
      {badges ? (
        <Inline gap="tight" size="fixed">
          {badges}
        </Inline>
      ) : null}
      {endMark ? <View className="max-w-[45%] shrink-0">{endMark}</View> : null}
    </>
  );

  const metaContent =
    statusLabel && identifier ? (
      <View className="min-w-0 flex-1 flex-row items-center gap-1">
        <View className="max-w-[50%] min-w-0 shrink">
          <Typography.Caption numberOfLines={1} tone="subtle">
            {statusLabel}
          </Typography.Caption>
        </View>
        <Typography.Caption fit="fixed" tone="subtle">
          ·
        </Typography.Caption>
        <Typography.Caption
          ellipsizeMode="middle"
          fit="remaining"
          format="code"
          numberOfLines={1}
          tone="subtle"
        >
          {identifier}
        </Typography.Caption>
      </View>
    ) : identifier ? (
      <Typography.Caption
        ellipsizeMode="middle"
        fit="remaining"
        format="code"
        numberOfLines={1}
        tone="subtle"
      >
        {identifier}
      </Typography.Caption>
    ) : statusLabel ? (
      <Typography.Caption fit="remaining" numberOfLines={1} tone="subtle">
        {statusLabel}
      </Typography.Caption>
    ) : (
      <View className="flex-1" />
    );

  const trailingSlot = children ? <View className="max-w-[55%] shrink-0">{children}</View> : null;

  const line1 = <View className="min-w-0 flex-row items-center gap-2">{line1Content}</View>;
  const line2 = hasSecondLine ? (
    <View className="min-w-0 flex-row items-center gap-2">
      {metaContent}
      {trailingSlot}
    </View>
  ) : null;

  if (!selection && onPress) {
    if (children) {
      return (
        <View className="min-h-14 flex-row items-center gap-3 px-4 py-2">
          <Pressable
            accessible={false}
            className="shrink-0 active:opacity-60"
            disabled={disabled}
            importantForAccessibility="no-hide-descendants"
            onPress={onPress}
          >
            {avatar}
          </Pressable>
          <View className="min-w-0 flex-1 gap-0.5">
            <Pressable
              accessibilityActions={accessibilityActions}
              accessibilityHint={accessibilityHint}
              accessibilityLabel={accessibilityLabel}
              accessibilityRole="button"
              accessibilityState={{ disabled }}
              className="min-w-0 flex-row items-center gap-2 active:opacity-60"
              disabled={disabled}
              onAccessibilityAction={onAccessibilityAction}
              onPress={onPress}
            >
              {line1Content}
            </Pressable>
            <View className="min-w-0 flex-row items-center gap-2">
              <Pressable
                accessible={false}
                className="min-w-0 flex-1 flex-row items-center active:opacity-60"
                disabled={disabled}
                importantForAccessibility="no-hide-descendants"
                onPress={onPress}
              >
                {metaContent}
              </Pressable>
              {trailingSlot}
            </View>
          </View>
        </View>
      );
    }

    return (
      <Pressable
        accessibilityActions={accessibilityActions}
        accessibilityHint={accessibilityHint}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        className={cn(
          rowHeightClassName,
          'flex-row items-center gap-3 px-4 py-2 active:opacity-60',
        )}
        disabled={disabled}
        onAccessibilityAction={onAccessibilityAction}
        onPress={onPress}
      >
        {avatar}
        <ContentStack gap="detail" size="remaining">
          {line1}
          {line2}
        </ContentStack>
      </Pressable>
    );
  }

  if (!selection) {
    return (
      <View
        accessibilityLabel={children ? undefined : accessibilityLabel}
        accessible={!children}
        className={cn(rowHeightClassName, 'flex-row items-center gap-3 px-4 py-2')}
      >
        {avatar}
        <ContentStack gap="detail" size="remaining">
          {line1}
          {line2}
        </ContentStack>
      </View>
    );
  }

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selection.isSelected, disabled: selection.isDisabled }}
      className={pressSurface.list.itemInsetClassName}
      disabled={selection.isDisabled}
      onPress={selection.onToggle}
    >
      {({ pressed }) => (
        <View
          className={cn(
            rowHeightClassName,
            'flex-row items-center gap-3 px-2 py-2',
            pressSurface.list.itemRadiusClassName,
            pressed && 'bg-foreground/5',
          )}
          collapsable={false}
        >
          <SelectionIndicator
            disabled={selection.isDisabled}
            recyclingKey={selection.recyclingKey}
            selected={selection.isSelected}
          />
          {avatar}
          <ContentStack gap="detail" size="remaining">
            {line1}
            {line2}
          </ContentStack>
        </View>
      )}
    </Pressable>
  );
}
