import { useCallback } from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';

import { haptics } from '../../haptics';
import {
  BOTTOM_TAB_BAR_PILL_HEIGHT,
  BOTTOM_TAB_BAR_PILL_WIDTH,
  type BottomTabBarItem,
  type BottomTabBarProps,
} from './bottom-tab-bar.types';

const DETACHED_STYLE: ViewStyle = {
  height: 1,
  left: 0,
  opacity: 0,
  overflow: 'hidden',
  position: 'absolute',
  top: 0,
  width: 1,
};

/** Default fallback for non-iOS platforms and type resolution. */
export function BottomTabBar<TValue extends string>({
  accessibilityLabel,
  containerRef,
  interactive = true,
  items,
  onLayout,
  onValueChange,
  renderItemWrapper,
  style,
  suppressIndicator = false,
  testID,
  value,
}: BottomTabBarProps<TValue>) {
  const handleSelect = useCallback(
    (item: BottomTabBarItem<TValue>) => {
      if (item.value !== value) {
        haptics.selection();
      }
      onValueChange(item.value);
    },
    [onValueChange, value],
  );

  return (
    <View
      ref={containerRef}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="tablist"
      className="h-12 w-full flex-row items-center px-6"
      onLayout={onLayout}
      pointerEvents={interactive ? 'auto' : 'none'}
      style={style}
      testID={testID ? `${testID}-row` : undefined}
    >
      {items.map((item) => {
        if (item.detached) {
          const detachedButton = (
            <Pressable
              accessibilityLabel={item.accessibilityLabel}
              accessibilityRole="tab"
              accessibilityState={{ disabled: item.disabled, selected: false }}
              disabled
              testID={item.testID}
            >
              {item.renderIcon({ isActive: false })}
            </Pressable>
          );
          return (
            <View
              key={item.value}
              pointerEvents="none"
              style={DETACHED_STYLE}
              testID={testID ? `${testID}-detached-${item.value}` : undefined}
            >
              {renderItemWrapper ? renderItemWrapper(item, detachedButton) : detachedButton}
            </View>
          );
        }

        if (item.isPreview) {
          return (
            <View
              key={item.value}
              className="h-12 flex-1 items-center justify-center"
              testID={testID ? `${testID}-preview-${item.value}` : undefined}
            >
              <View
                className="bg-secondary-active/75 dark:bg-secondary-active items-center justify-center overflow-hidden rounded-full"
                style={{ height: BOTTOM_TAB_BAR_PILL_HEIGHT, width: BOTTOM_TAB_BAR_PILL_WIDTH }}
              >
                <View
                  className="border-border-selected absolute inset-0 rounded-full border border-dashed"
                  pointerEvents="none"
                  testID={testID ? `${testID}-dashed-border-${item.value}` : undefined}
                />
                {item.renderIcon({ isActive: true })}
              </View>
            </View>
          );
        }

        const isActive = value === item.value;
        const button = (
          <Pressable
            accessibilityLabel={item.accessibilityLabel}
            accessibilityRole="tab"
            accessibilityState={{ disabled: item.disabled, selected: isActive }}
            className="h-full w-full items-center justify-center"
            disabled={item.disabled || !interactive}
            onPress={() => handleSelect(item)}
            testID={item.testID}
          >
            <View
              className={
                isActive && !suppressIndicator
                  ? 'bg-secondary-active/75 dark:bg-secondary-active items-center justify-center rounded-full'
                  : 'items-center justify-center rounded-full'
              }
              collapsable={false}
              style={{ height: BOTTOM_TAB_BAR_PILL_HEIGHT, width: BOTTOM_TAB_BAR_PILL_WIDTH }}
            >
              {item.renderIcon({ isActive })}
            </View>
          </Pressable>
        );

        return (
          <View key={item.value} className="h-12 flex-1 items-center justify-center">
            {renderItemWrapper ? renderItemWrapper(item, button) : button}
          </View>
        );
      })}
    </View>
  );
}
