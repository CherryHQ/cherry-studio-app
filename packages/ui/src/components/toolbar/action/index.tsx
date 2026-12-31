import { ActionMenu } from '@ui/components/menu';
import { Surface } from '@ui/components/surface';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { cn } from '@ui/utils/cn';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type {
  HeaderActionTargetSize,
  HeaderActionProps,
  HeaderActionTone,
  HeaderToolbarAction,
} from '../toolbar.types';

const HEADER_ACTION_BASE_CLASS_NAME = 'items-center justify-center rounded-full';

const HEADER_ICON_ACTION_CLASS_NAMES: Record<HeaderActionTargetSize, string> = {
  surface: `size-10 ${HEADER_ACTION_BASE_CLASS_NAME}`,
  'touch-target': `size-12 ${HEADER_ACTION_BASE_CLASS_NAME}`,
};
type HeaderIconButtonProps = {
  accessibilityLabel: string;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  onPress?: () => void;
  targetSize?: HeaderActionTargetSize;
  testID?: string;
};

export function HeaderIconButton({
  accessibilityLabel,
  children,
  className,
  disabled,
  onPress,
  targetSize = 'surface',
  testID,
}: HeaderIconButtonProps) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className={cn(
        HEADER_ICON_ACTION_CLASS_NAMES[targetSize],
        'active:opacity-60',
        disabled && 'opacity-40',
        className,
      )}
      disabled={disabled}
      hitSlop={targetSize === 'surface' ? 8 : undefined}
      onPress={onPress}
      testID={testID}
    >
      {children}
    </Pressable>
  );
}
/** Owns the visual and interaction contract for every standard top-bar action. */
export function HeaderAction({
  action,
  targetSize = 'surface',
  tone = 'default',
}: HeaderActionProps) {
  const contentClassName = tone === 'inverse' ? 'text-constant-white' : 'text-foreground';
  const iconActionClassName = HEADER_ICON_ACTION_CLASS_NAMES[targetSize];

  switch (action.type) {
    case 'custom':
      return (
        <View className={iconActionClassName} testID={action.testID}>
          {action.element}
        </View>
      );

    case 'menu': {
      const Icon = action.icon;

      return (
        <ActionMenu items={action.items}>
          <View
            accessibilityLabel={action.accessibilityLabel}
            accessibilityRole="button"
            accessibilityState={{ disabled: action.disabled }}
            className={cn(iconActionClassName, action.disabled && 'opacity-40')}
            pointerEvents={action.disabled ? 'none' : 'auto'}
            testID={action.testID}
          >
            <Icon className={cn('size-4.5', contentClassName)} />
          </View>
        </ActionMenu>
      );
    }

    case 'label':
      return (
        <TactilePressable
          accessibilityLabel={action.accessibilityLabel ?? action.label}
          accessibilityRole="button"
          accessibilityState={{ disabled: action.disabled }}
          className={cn(
            HEADER_ACTION_BASE_CLASS_NAME,
            targetSize === 'touch-target' ? 'min-h-12 min-w-16' : 'min-h-10',
            'px-3 active:opacity-60',
            action.disabled && 'opacity-40',
          )}
          disabled={action.disabled}
          onPress={action.onPress}
          testID={action.testID}
        >
          <Text className={cn('font-semibold text-base', contentClassName)}>{action.label}</Text>
        </TactilePressable>
      );

    case 'icon': {
      const Icon = action.icon;

      return (
        <HeaderIconButton
          accessibilityLabel={action.accessibilityLabel}
          disabled={action.disabled}
          onPress={action.onPress}
          targetSize={targetSize}
          testID={action.testID}
        >
          <Icon className={cn('size-4.5', contentClassName)} />
        </HeaderIconButton>
      );
    }
  }
}
const GROUP_BASE_CLASS_NAME = 'absolute inset-1.5 rounded-full';
const INVERSE_GROUP_CLASS_NAME = `${GROUP_BASE_CLASS_NAME} bg-constant-black/55 shadow-sm`;

/**
 * Draws the shared action surface in the app's own layout: Android's header and any pane, where
 * no native toolbar supplies it.
 */
export function InlineHeaderActionGroup({
  actions,
  tone = 'default',
}: {
  actions: readonly HeaderToolbarAction[];
  tone?: HeaderActionTone;
}) {
  if (actions.length === 0) {
    return null;
  }

  return (
    <View className="relative flex-row items-center">
      {/* Actions own adjacent, non-overlapping targets. The inset surface stays
          36dp tall: one icon action forms a circle, while a short label action
          expands to a capsule instead of collapsing to the same geometry. */}
      {tone === 'inverse' ? (
        <View className={INVERSE_GROUP_CLASS_NAME} pointerEvents="none" />
      ) : (
        <View className={GROUP_BASE_CLASS_NAME} pointerEvents="none">
          <Surface className="shadow-xs" shape="pill" style={StyleSheet.absoluteFill} />
        </View>
      )}
      {actions.map((action) => (
        <HeaderAction action={action} key={action.key} targetSize="touch-target" tone={tone} />
      ))}
    </View>
  );
}
