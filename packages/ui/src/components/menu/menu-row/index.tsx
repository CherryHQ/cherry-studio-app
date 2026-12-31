import { type ReactNode, useCallback } from 'react';
import {
  type AccessibilityRole,
  type AccessibilityState,
  type AccessibilityValue,
  Pressable,
  Text,
  View,
  type ViewInstance,
} from 'react-native';
import { Pressable as GesturePressable } from 'react-native-gesture-handler';

import { cn } from '../../../utils';
import { pressSurface } from '../../../utils/press-surface';
import { useMenuInteraction } from '../menu-interaction';

const ROW_CLASS_NAMES = {
  compact: `min-h-11 flex-row items-center gap-2.5 px-3 py-2 ${pressSurface.menu.itemRadiusClassName}`,
  metadata: `min-h-11 flex-row items-center gap-2 px-2.5 py-2 ${pressSurface.menu.itemRadiusClassName}`,
  message: `min-h-11 flex-row items-center gap-3 px-3 py-2 ${pressSurface.menu.itemRadiusClassName}`,
  default: `min-h-14 flex-row items-center gap-3 px-3 py-2 ${pressSurface.menu.itemRadiusClassName}`,
} as const;

export type MenuRowVariant = keyof typeof ROW_CLASS_NAMES;

/** Every action and toggle has one press target and one accessible node; default rows wrap while compact rows stay single-line. */
export function MenuRow({
  accessibilityHint,
  accessibilityLabel,
  accessibilityRole = 'menuitem',
  accessibilityState,
  accessibilityValue,
  destructive = false,
  disabled = false,
  icon,
  label,
  muted = false,
  onPress,
  testID,
  trailing,
  variant = 'default',
}: {
  accessibilityHint?: string;
  accessibilityLabel?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: AccessibilityState;
  accessibilityValue?: AccessibilityValue;
  destructive?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  label: string;
  muted?: boolean;
  onPress: () => void;
  testID?: string;
  trailing?: ReactNode;
  variant?: MenuRowVariant;
}) {
  const { close, isOpen, registerItem, shouldUseNativePresses } = useMenuInteraction();
  const register = useCallback(
    (item: ViewInstance | null) => (item ? registerItem?.(item) : undefined),
    [registerItem],
  );
  const rowClassName = ROW_CLASS_NAMES[variant];

  const pressableProps = {
    accessibilityHint,
    accessibilityLabel: accessibilityLabel ?? label,
    accessibilityRole,
    accessibilityState: { ...accessibilityState, disabled },
    accessibilityValue,
    disabled,
    onPress: () => {
      if (isOpen && !disabled) {
        close(onPress);
      }
    },
    ref: register,
    testID,
  };
  const content = (
    <>
      {icon ? (
        <MenuRowDecoration>
          {variant !== 'default' ? (
            icon
          ) : (
            <View className="size-10 items-center justify-center rounded-full bg-secondary">
              {icon}
            </View>
          )}
        </MenuRowDecoration>
      ) : null}
      <Text
        className={cn(
          'min-w-0 flex-1',
          variant === 'metadata'
            ? 'text-[13px] font-medium tabular-nums'
            : variant === 'compact'
              ? 'font-medium text-sm'
              : 'text-base',
          destructive
            ? 'text-destructive'
            : muted
              ? 'text-muted-foreground'
              : 'text-popover-foreground',
        )}
        numberOfLines={variant === 'compact' ? 1 : undefined}
      >
        {label}
      </Text>
      {trailing ? (
        <MenuRowDecoration className={variant === 'compact' ? 'shrink-0' : undefined}>
          {trailing}
        </MenuRowDecoration>
      ) : null}
    </>
  );

  if (shouldUseNativePresses) {
    return (
      <GesturePressable {...pressableProps}>
        {({ pressed }) => (
          // Uniwind's interactive selectors belong to RN Pressable. Keep the
          // row's geometry and pressed/disabled styling on a native View here.
          <View
            className={cn(
              rowClassName,
              pressed && 'bg-secondary-active',
              disabled ? 'opacity-40' : muted && 'opacity-60',
            )}
            collapsable={false}
          >
            {content}
          </View>
        )}
      </GesturePressable>
    );
  }

  return (
    <Pressable
      {...pressableProps}
      className={cn(
        rowClassName,
        'active:bg-secondary-active disabled:opacity-40',
        !disabled && muted && 'opacity-60',
      )}
    >
      {content}
    </Pressable>
  );
}

function MenuRowDecoration({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <View
      accessibilityElementsHidden
      accessible={false}
      className={className}
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      {children}
    </View>
  );
}
