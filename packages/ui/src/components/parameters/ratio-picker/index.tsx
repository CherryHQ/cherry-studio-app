import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { ContentStack } from '@ui/layout/content-stack';
import { useLayoutWidth } from '@ui/layout/use-layout-width';
import { useLiveReducedMotion } from '@ui/motion-preferences';
import { useEffect, useRef } from 'react';
import {
  I18nManager,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
} from 'react-native';

const PAGE_INSET = 24;
const RATIO_GAP = 8;

type Shape = { height: number; width: number };
type RatioChoice = {
  label: string;
  option: string;
  pixels?: string;
  ratio?: Shape;
  testID?: string;
};

function Strip({
  label,
  onSelect,
  cards,
  selected,
  testID,
}: {
  label: string;
  onSelect: (option: string) => void;
  cards: readonly RatioChoice[];
  selected?: string;
  testID?: string;
}) {
  const scroller = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);
  const reduced = useLiveReducedMotion();
  const { onLayout, width: viewportWidth } = useLayoutWidth();
  const { onLayout: onTextLayout, width: textWidth } = useLayoutWidth();
  const hasPixels = cards.some(({ pixels }) => pixels !== undefined);
  const cardWidth = Math.max(hasPixels ? 96 : 72, Math.ceil(textWidth) + 20);
  const selectedIndex = cards.findIndex(({ option }) => option === selected);
  const cardCount = cards.length;

  useEffect(() => {
    if (selectedIndex < 0 || viewportWidth === 0) return;
    // Android scroll offsets are physical. iOS exposes logical offsets in RTL.
    const index =
      I18nManager.isRTL && Platform.OS === 'android'
        ? cardCount - 1 - selectedIndex
        : selectedIndex;
    const start = PAGE_INSET + index * (cardWidth + RATIO_GAP);
    const end = start + cardWidth;
    const currentOffset = offset.current;
    if (start < currentOffset || end > currentOffset + viewportWidth) {
      const x = start < currentOffset ? start : end - viewportWidth;
      scroller.current?.scrollTo({ x, animated: !reduced });
    }
  }, [cardCount, cardWidth, reduced, selectedIndex, viewportWidth]);

  return (
    <View className="gap-2 py-1">
      <Text className="px-6 font-medium text-foreground text-sm">{label}</Text>
      <View
        accessibilityElementsHidden
        className="absolute start-0 top-0 items-start opacity-0"
        importantForAccessibility="no-hide-descendants"
        onLayout={onTextLayout}
        pointerEvents="none"
      >
        {cards.map(({ label: ratio, option, pixels }) => (
          <View key={option}>
            <Text className="font-semibold text-sm tabular-nums">{ratio}</Text>
            {pixels ? <Text className="text-xs tabular-nums">{pixels}</Text> : null}
          </View>
        ))}
      </View>
      <ScrollView
        contentContainerStyle={styles.ratioContent}
        horizontal
        keyboardShouldPersistTaps="handled"
        onLayout={onLayout}
        onScroll={(event) => {
          offset.current = event.nativeEvent.contentOffset.x;
        }}
        ref={scroller}
        scrollEventThrottle={16}
        showsHorizontalScrollIndicator={false}
        testID={testID}
      >
        {cards.map(({ label: ratioLabel, option, pixels, ratio, testID: optionTestID }) => {
          const isSelected = option === selected;
          return (
            <Pressable
              accessibilityLabel={pixels ? `${ratioLabel} · ${pixels}` : ratioLabel}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              className={
                isSelected
                  ? 'items-center gap-1 rounded-xl border-2 border-border-selected bg-secondary px-2 py-2 active:opacity-70'
                  : 'items-center gap-1 rounded-xl border border-border p-2.5 active:opacity-70'
              }
              key={option}
              onPress={() => onSelect(option)}
              style={{ width: cardWidth }}
              testID={optionTestID}
            >
              <View className="size-10 items-center justify-center">
                <View
                  className={
                    ratio
                      ? isSelected
                        ? 'rounded-sm bg-foreground'
                        : 'rounded-sm border border-foreground/25 bg-foreground/10'
                      : isSelected
                        ? 'size-6 rounded-sm border-2 border-dashed border-foreground'
                        : 'size-6 rounded-sm border border-dashed border-foreground/40'
                  }
                  style={ratio ? ratioShapeSize(ratio, 24 * 24, 34) : undefined}
                />
              </View>
              <ContentStack align="center">
                <Text
                  className={
                    isSelected
                      ? 'font-semibold text-foreground text-sm tabular-nums'
                      : 'font-medium text-foreground text-sm tabular-nums'
                  }
                >
                  {ratioLabel}
                </Text>
                {pixels ? <Typography.Caption format="numeric">{pixels}</Typography.Caption> : null}
              </ContentStack>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** Equal-area rectangles keep common ratios equally prominent within the shape stage. */
function ratioShapeSize(
  ratio: Shape,
  area: number,
  maxSide: number,
): { height: number; width: number } {
  const width = Math.sqrt((area * ratio.width) / ratio.height);
  const height = area / width;
  const scale = Math.min(1, maxSide / width, maxSide / height);
  return { height: Math.max(8, height * scale), width: Math.max(8, width * scale) };
}

function Shortcuts({
  choices,
  testID,
}: {
  choices: readonly {
    accessibilityLabel: string;
    label: string;
    ratio: Shape;
    selected: boolean;
    testID?: string;
    onPress: () => void;
  }[];
  testID?: string;
}) {
  return (
    <ScrollView
      alwaysBounceHorizontal={false}
      contentContainerClassName="items-center gap-2 py-0.5"
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      testID={testID}
    >
      {choices.map(
        ({
          accessibilityLabel,
          label,
          ratio,
          selected: isSelected,
          testID: optionTestID,
          onPress,
        }) => {
          const scale = 18 / Math.max(ratio.width, ratio.height);
          return (
            <TactilePressable
              accessibilityLabel={accessibilityLabel}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              className="active:opacity-70"
              contentClassName={`min-h-10 min-w-20 flex-row items-center justify-center gap-2 rounded-full border px-3 py-2 ${isSelected ? 'border-foreground bg-foreground' : 'border-border-strong bg-card/95'}`}
              hitSlop={2}
              key={label}
              onPress={onPress}
              testID={optionTestID}
            >
              <View className="size-5 items-center justify-center" pointerEvents="none">
                <View
                  className={
                    isSelected
                      ? 'rounded-xs border border-background bg-background/20'
                      : 'rounded-xs border border-muted-foreground bg-secondary'
                  }
                  style={{
                    height: Math.max(5, ratio.height * scale),
                    width: Math.max(5, ratio.width * scale),
                  }}
                />
              </View>
              <Typography.Caption
                emphasis="medium"
                tone={isSelected ? 'inverse' : 'card'}
                numberOfLines={1}
              >
                {label}
              </Typography.Caption>
            </TactilePressable>
          );
        },
      )}
    </ScrollView>
  );
}

export const RatioPicker = Object.assign(Strip, { Shortcuts });

const styles = StyleSheet.create({
  ratioContent: { gap: RATIO_GAP, paddingHorizontal: PAGE_INSET },
});
