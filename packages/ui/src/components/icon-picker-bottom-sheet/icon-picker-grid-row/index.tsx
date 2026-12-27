import { memo } from 'react';
import { Text, View } from 'react-native';

import { cn } from '../../../utils';
import { IconGridTile } from '../../icon-grid-tile';
import type { IconPickerItem } from '../icon-picker-bottom-sheet.types';

const FRAME_PADDING = 8;
const MIN_TOUCH_SIZE = 48;

export type IconPickerGridRowProps<TValue extends string = string> = {
  columns: number;
  iconSize: number;
  items: readonly IconPickerItem<TValue>[];
  onPressItem: (value: TValue, selected: boolean) => void;
  selectedValue: TValue | null;
  testID?: string;
};

function IconPickerGridRowView<TValue extends string>({
  columns,
  iconSize,
  items,
  onPressItem,
  selectedValue,
  testID,
}: IconPickerGridRowProps<TValue>) {
  const frameSize = Math.max(iconSize + FRAME_PADDING, MIN_TOUCH_SIZE);
  return (
    <View className="flex-row items-start gap-2 pb-2">
      {/* Reuse fixed column slots across recycled LegendList rows to avoid tile remounts. */}
      {Array.from({ length: columns }, (_, colIndex) => {
        const item = items[colIndex];
        if (!item) {
          return <View className="min-w-0 flex-1" key={`slot-${colIndex}`} />;
        }
        const selected = item.value === selectedValue;
        return (
          <IconGridTile
            accessibilityLabel={item.accessibilityLabel ?? item.label ?? item.value}
            className="min-w-0 flex-1 items-center py-1"
            key={`slot-${colIndex}`}
            onPressItem={onPressItem}
            selected={selected}
            testID={testID}
            value={item.value}
          >
            <View
              className={cn(
                'items-center justify-center overflow-hidden rounded-xl bg-card',
                selected ? 'border-2 border-foreground' : 'border border-border-subtle',
              )}
              style={{ height: frameSize, width: frameSize }}
            >
              {item.renderIcon({ selected, size: iconSize })}
            </View>
            {item.label ? (
              <Text
                className={cn(
                  'w-full px-0.5 text-center text-xs',
                  selected ? 'font-medium text-foreground' : 'text-muted-foreground',
                )}
                numberOfLines={1}
              >
                {item.label}
              </Text>
            ) : null}
          </IconGridTile>
        );
      })}
    </View>
  );
}

export const IconPickerGridRow = memo(IconPickerGridRowView) as typeof IconPickerGridRowView;
