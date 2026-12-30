import { useLayoutEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptics } from '../../../../haptics';
import { useTactilePress } from '../../../button/use-tactile-press';

type EmojiCellProps = {
  label: string;
  value: string;
  onSelect: (emoji: string) => void;
  selected: boolean;
  testID?: string;
};

/** Reset the press animation when the list reuses this slot for another emoji. */
export function EmojiCell({ label, value, onSelect, selected, testID }: EmojiCellProps) {
  const { animatedStyle, handlePressIn, handlePressOut, scale } = useTactilePress();
  const previous = useRef(value);

  useLayoutEffect(() => {
    if (previous.current !== value) {
      previous.current = value;
      handlePressOut();
      scale.set(1);
    }
  }, [handlePressOut, scale, value]);

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      className="min-w-0 flex-1 items-center justify-center"
      onPress={() => {
        haptics.selection();
        onSelect(value);
      }}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      testID={testID ? `${testID}-item-${value}` : undefined}
    >
      <Animated.View className="size-11 items-center justify-center" style={animatedStyle}>
        {selected ? (
          <View className="absolute inset-0 rounded-xl border-2 border-border-selected bg-secondary" />
        ) : null}
        <Text allowFontScaling={false} numberOfLines={1} style={styles.glyph}>
          {value}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  glyph: { fontSize: 30, includeFontPadding: false, lineHeight: 38 },
});
