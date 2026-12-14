import { Pressable, Text, View } from 'react-native';

import { cn } from '../../utils';
import type { TabsProps } from './tabs.types';

/** Product tab styles share geometry and accessibility on every platform. */
export function TabsContent<TValue extends string>({
  accessibilityLabel,
  items,
  layout = 'fill',
  onValueChange,
  style,
  testID,
  value,
  variant,
}: TabsProps<TValue>) {
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="tablist"
      className={cn(
        'flex-row',
        layout === 'hug' ? 'self-start' : 'w-full',
        variant === 'capsule' && 'gap-1 rounded-full bg-secondary p-1',
        variant === 'segmented' && 'gap-1 rounded-xl bg-secondary p-1',
        variant === 'floating' &&
          'gap-0.5 rounded-full bg-[var(--gray-200)]/82 p-[3px] dark:bg-[var(--gray-200)]/88 shadow-lg shadow-constant-black/10',
        variant === 'underline' && 'w-full gap-6 border-b border-border-subtle',
        variant === 'chips' && 'gap-1.5',
        variant === 'pill' && 'gap-1',
      )}
      style={style}
      testID={testID}
    >
      {items.map((item) => {
        const isSelected = item.value === value;
        const state = { isDisabled: Boolean(item.disabled), isSelected };
        return (
          <Pressable
            accessibilityLabel={item.label}
            accessibilityRole="tab"
            accessibilityState={{ disabled: item.disabled, selected: isSelected }}
            className={cn(
              'items-center justify-center disabled:opacity-40',
              layout === 'fill' && 'min-w-0 flex-1',
              variant === 'capsule' && 'min-h-11 rounded-full px-2 py-1 active:opacity-60',
              variant === 'capsule' && isSelected && 'bg-card dark:bg-secondary-active',
              variant === 'segmented' && 'rounded-lg px-2 py-1.5',
              variant === 'segmented' && isSelected && 'bg-card',
              variant === 'floating' && 'min-h-9 rounded-full px-3.5 py-2',
              variant === 'floating' && isSelected && 'bg-card dark:bg-[var(--gray-500)]',
              variant === 'chips' && 'rounded-lg px-2 py-2',
              variant === 'chips' && (isSelected ? 'bg-foreground' : 'bg-secondary'),
              variant === 'underline' && 'border-b-2 py-2.5',
              variant === 'underline' && (isSelected ? 'border-foreground' : 'border-transparent'),
              variant === 'pill' && 'min-h-10 rounded-full px-4 py-2',
              variant === 'pill' && isSelected && 'bg-secondary',
            )}
            disabled={item.disabled}
            hitSlop={variant === 'capsule' ? undefined : { top: 5, bottom: 5 }}
            key={item.value}
            onPress={() => onValueChange(item.value)}
            testID={item.testID}
          >
            {item.children !== undefined ? (
              typeof item.children === 'function' ? (
                item.children(state)
              ) : (
                item.children
              )
            ) : (
              <Text
                className={cn(
                  'text-center',
                  variant === 'pill'
                    ? 'text-base'
                    : variant === 'underline' || variant === 'capsule'
                      ? 'text-sm'
                      : 'text-xs',
                  isSelected
                    ? cn(variant === 'pill' ? 'font-medium' : 'font-semibold', 'text-foreground')
                    : 'text-muted-foreground',
                  variant === 'chips' && isSelected && 'text-background',
                  variant === 'capsule' && 'font-medium',
                )}
              >
                {item.label}
              </Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}
