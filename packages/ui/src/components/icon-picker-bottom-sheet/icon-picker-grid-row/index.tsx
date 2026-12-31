import { memo, useLayoutEffect, useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptics } from '../../../haptics';
import { cn } from '../../../utils/cn';
import { useTactilePress } from '../../button/use-tactile-press';
import type { IconPickerItem } from '../icon-picker-bottom-sheet.types';

const FRAME_PADDING = 8;
const MIN_TOUCH_SIZE = 48;

type IconPickerTileProps<TValue extends string> = {
  iconSize: number;
  item: IconPickerItem<TValue>;
  onPressItem: (value: TValue, selected: boolean) => void;
  selected: boolean;
  testID?: string;
};

function IconPickerTile<TValue extends string>({
  iconSize,
  item,
  onPressItem,
  selected,
  testID,
}: IconPickerTileProps<TValue>) {
  const { animatedStyle, handlePressIn, handlePressOut, scale } = useTactilePress();
  const prevValueRef = useRef(item.value);
  const frameSize = Math.max(iconSize + FRAME_PADDING, MIN_TOUCH_SIZE);

  useLayoutEffect(() => {
    if (prevValueRef.current !== item.value) {
      prevValueRef.current = item.value;
      handlePressOut();
      scale.set(1);
    }
  }, [handlePressOut, item.value, scale]);

  return (
    <Pressable
      accessibilityLabel={item.accessibilityLabel ?? item.label ?? item.value}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      className="min-w-0 flex-1 items-center py-1"
      onPress={() => {
        haptics.selection();
        onPressItem(item.value, selected);
      }}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      testID={testID ? `${testID}-item-${item.value}` : undefined}
    >
      <Animated.View className="w-full items-center gap-1.5" style={animatedStyle}>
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
      </Animated.View>
    </Pressable>
  );
}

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
  return (
    <View className="flex-row items-start gap-2 pb-2">
      {/* Reuse fixed column slots across recycled LegendList rows to avoid tile remounts. */}
      {Array.from({ length: columns }, (_, colIndex) => {
        const item = items[colIndex];
        if (!item) {
          return <View className="min-w-0 flex-1" key={`slot-${colIndex}`} />;
        }
        return (
          <IconPickerTile
            iconSize={iconSize}
            item={item}
            key={`slot-${colIndex}`}
            onPressItem={onPressItem}
            selected={item.value === selectedValue}
            testID={testID}
          />
        );
      })}
    </View>
  );
}

export const IconPickerGridRow = memo(IconPickerGridRowView) as typeof IconPickerGridRowView;
