import { ActionMenu, TactilePressable } from '@cherrystudio/ui/components';
import { cn } from '@cherrystudio/ui/utils';
import { Text, View } from 'react-native';

import type { HeaderActionProps } from './HeaderAction.types';
import {
  HEADER_ACTION_BASE_CLASS_NAME,
  HEADER_ICON_ACTION_CLASS_NAMES,
} from './headerActionStyles';
import { HeaderIconButton } from './HeaderIconButton';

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
            className={cn(iconActionClassName, action.disabled && 'opacity-50')}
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
            action.disabled && 'opacity-50',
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
