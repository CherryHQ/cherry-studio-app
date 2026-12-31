import { Text, View } from 'react-native';

import { cn } from '../../utils/cn';
import { useLocked } from '../locked/locked-context';
import { LockedTrigger } from '../locked/locked-trigger';
import { Tabs as TabsControl } from './control';
import type { TabsProps } from './tabs.types';

/** Segmented choice; a locked one keeps every option visible and outlines the chosen one. */
export function Tabs<TValue extends string>(props: TabsProps<TValue>) {
  const locked = useLocked(props.locked);
  return locked ? <LockedTabs {...props} /> : <TabsControl {...props} />;
}

function LockedTabs<TValue extends string>({
  accessibilityLabel,
  items,
  layout = 'fill',
  testID,
  value,
}: TabsProps<TValue>) {
  const selected = items.find((item) => item.value === value);
  return (
    <LockedTrigger
      accessibilityLabel={[accessibilityLabel, selected?.label].filter(Boolean).join(', ')}
      testID={testID}
    >
      <View
        className={cn(
          'min-h-10 flex-row rounded-full bg-secondary p-1',
          layout === 'hug' ? 'self-start' : 'w-full',
        )}
      >
        {items.map((item) => (
          <View
            className={cn(
              'min-h-8 items-center justify-center rounded-full',
              layout === 'hug' ? 'px-4' : 'flex-1 px-2',
              item.value === value && 'border border-border-strong',
            )}
            collapsable={false}
            key={item.value}
          >
            <Text
              className={cn(
                'font-medium text-sm',
                item.value === value ? 'text-foreground' : 'text-foreground-disabled',
              )}
              maxFontSizeMultiplier={1.2}
              numberOfLines={1}
            >
              {item.label}
            </Text>
          </View>
        ))}
      </View>
    </LockedTrigger>
  );
}

export type { TabsItem, TabsItemState, TabsLayout, TabsProps, TabsVariant } from './tabs.types';
