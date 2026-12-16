import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { spring } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { cn } from '../../utils';
import type { TabsProps } from './tabs.types';

const TRACK_INSET = 4;
const TAB_SLIDE_SPRING = { ...spring.settle, reduceMotion: ReduceMotion.Never } as const;

type Segment = { width: number; x: number };

function evenSegment(width: number, count: number, index: number): Segment | undefined {
  if (width <= 0 || count <= 0) {
    return undefined;
  }
  const innerWidth = Math.max(0, width - TRACK_INSET * 2);
  const segmentWidth = innerWidth / count;
  return { width: segmentWidth, x: TRACK_INSET + segmentWidth * index };
}

function SegmentedTabs<TValue extends string>({
  accessibilityLabel,
  items,
  layout = 'fill',
  onValueChange,
  style,
  testID,
  value,
}: TabsProps<TValue>) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [hugSegments, setHugSegments] = useState<Record<string, Segment>>({});
  const reducedMotion = useLiveReducedMotion();
  const hasPositionedRef = useRef(false);
  const previousSegmentRef = useRef<Segment | undefined>(undefined);
  const translateX = useSharedValue(TRACK_INSET);
  const scaleX = useSharedValue(1);
  const selectedIndex = Math.max(
    0,
    items.findIndex((item) => item.value === value),
  );
  const segment =
    layout === 'hug' ? hugSegments[value] : evenSegment(measuredWidth, items.length, selectedIndex);
  const indicatorWidth = segment ? segment.width : 0;
  const indicatorX = segment ? segment.x : TRACK_INSET;

  useEffect(() => {
    if (!segment) {
      return;
    }

    const previousSegment = previousSegmentRef.current;
    previousSegmentRef.current = segment;

    if (reducedMotion || !hasPositionedRef.current || !previousSegment || segment.width <= 0) {
      hasPositionedRef.current = true;
      translateX.set(indicatorX);
      scaleX.set(1);
      return;
    }

    // Seed visual bounds from the previous pill using compositor-only `translateX` + `scaleX`
    // so changing widths never mutate layout properties inside `useAnimatedStyle`.
    const startScaleX = previousSegment.width / segment.width;
    const startTranslateX = previousSegment.x + (previousSegment.width - segment.width) / 2;
    translateX.set(startTranslateX);
    scaleX.set(startScaleX);
    translateX.set(withSpring(indicatorX, TAB_SLIDE_SPRING));
    scaleX.set(withSpring(1, TAB_SLIDE_SPRING));
  }, [indicatorX, reducedMotion, scaleX, segment, translateX]);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() }, { scaleX: scaleX.get() }],
  }));

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="tablist"
      className={cn(
        'min-h-10 flex-row items-center overflow-hidden rounded-full bg-secondary p-1',
        layout === 'hug' ? 'self-start' : 'w-full',
      )}
      onLayout={(event) => {
        setMeasuredWidth(event.nativeEvent.layout.width);
      }}
      style={style}
      testID={testID}
    >
      {indicatorWidth > 0 ? (
        <Animated.View
          className="absolute left-0 rounded-full bg-card shadow-xs dark:bg-secondary-active"
          pointerEvents="none"
          style={[
            {
              bottom: TRACK_INSET,
              top: TRACK_INSET,
              width: indicatorWidth,
            },
            indicatorStyle,
          ]}
          testID={testID ? `${testID}-indicator` : undefined}
        />
      ) : null}
      {items.map((item) => {
        const isSelected = item.value === value;
        const customContent =
          typeof item.children === 'function'
            ? item.children({ isDisabled: Boolean(item.disabled), isSelected })
            : item.children;

        return (
          <Pressable
            accessibilityLabel={item.label}
            accessibilityRole="tab"
            accessibilityState={{ disabled: item.disabled, selected: isSelected }}
            className={cn(
              'min-h-8 items-center justify-center rounded-full py-1.5 active:opacity-70 disabled:opacity-40',
              layout === 'hug' ? 'px-4' : 'min-w-0 flex-1 px-2',
            )}
            disabled={item.disabled}
            hitSlop={{ bottom: 6, top: 6 }}
            key={item.value}
            onLayout={
              layout === 'hug'
                ? (event) => {
                    const { width, x } = event.nativeEvent.layout;
                    setHugSegments((current) =>
                      current[item.value]?.width === width && current[item.value]?.x === x
                        ? current
                        : { ...current, [item.value]: { width, x } },
                    );
                  }
                : undefined
            }
            onPress={() => onValueChange(item.value)}
            testID={item.testID}
          >
            {item.children !== undefined ? (
              customContent
            ) : (
              <Text
                adjustsFontSizeToFit
                className={cn(
                  'text-center text-sm',
                  isSelected
                    ? 'font-semibold text-foreground'
                    : 'font-medium text-muted-foreground',
                )}
                maxFontSizeMultiplier={1.2}
                minimumFontScale={0.9}
                numberOfLines={1}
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

/** Shared horizontal peer-view switcher with 3 converged variants. */
export function Tabs<TValue extends string>(props: TabsProps<TValue>) {
  const {
    accessibilityLabel,
    items,
    layout = 'fill',
    onValueChange,
    style,
    testID,
    value,
    variant = 'segmented',
  } = props;

  if (variant === 'segmented') {
    return <SegmentedTabs {...props} />;
  }

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="tablist"
      className={cn(
        'flex-row',
        layout === 'hug' ? 'self-start' : 'w-full',
        variant === 'underline' && 'w-full gap-6 border-b border-border-subtle',
        variant === 'pill' && 'gap-1.5',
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
              variant === 'underline' && 'border-b-2 py-2.5 active:opacity-70',
              variant === 'underline' && (isSelected ? 'border-foreground' : 'border-transparent'),
              variant === 'pill' && 'min-h-10 rounded-full border px-4 py-2',
              variant === 'pill' &&
                (isSelected
                  ? 'border-border-selected bg-secondary-active'
                  : 'border-transparent active:bg-secondary/60'),
            )}
            disabled={item.disabled}
            hitSlop={variant === 'pill' ? { top: 2, bottom: 2 } : { top: 6, bottom: 6 }}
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
                adjustsFontSizeToFit
                className={cn(
                  'text-center',
                  variant === 'pill' ? 'text-base' : 'text-sm',
                  isSelected
                    ? cn(variant === 'pill' ? 'font-medium' : 'font-semibold', 'text-foreground')
                    : 'font-medium text-muted-foreground',
                )}
                maxFontSizeMultiplier={1.2}
                minimumFontScale={0.9}
                numberOfLines={1}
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
