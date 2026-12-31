import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Pressable, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptics } from '../../../haptics';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { spring } from '../../../motion/tokens';
import { cn } from '../../../utils/cn';
import { useCommittedCallback } from '../../../utils/use-committed-callback';
import type { TabsItem, TabsProps } from '../tabs.types';

const TRACK_INSET = 4;
const SCRUB_PRESS_SUPPRESS_MS = 160;
const TAB_SLIDE_SPRING = { ...spring.settle, reduceMotion: ReduceMotion.Never } as const;

type Segment = { width: number; x: number };

function evenSegment(
  width: number,
  count: number,
  index: number,
  isRTL: boolean,
): Segment | undefined {
  if (width <= 0 || count <= 0) {
    return undefined;
  }
  const innerWidth = Math.max(0, width - TRACK_INSET * 2);
  const segmentWidth = innerWidth / count;
  const visualIndex = isRTL ? count - 1 - index : index;
  return { width: segmentWidth, x: TRACK_INSET + segmentWidth * visualIndex };
}

function renderSegmentedTabContent<TValue extends string>(
  item: TabsItem<TValue>,
  isSelected: boolean,
) {
  if (item.children !== undefined) {
    return typeof item.children === 'function'
      ? item.children({ isDisabled: Boolean(item.disabled), isSelected })
      : item.children;
  }

  return (
    <Text
      adjustsFontSizeToFit
      className={cn(
        'text-center text-sm',
        isSelected ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground',
      )}
      maxFontSizeMultiplier={1.2}
      minimumFontScale={0.9}
      numberOfLines={1}
    >
      {item.label}
    </Text>
  );
}

function SegmentedTabs<TValue extends string>({
  accessibilityLabel,
  items,
  layout = 'fill',
  onValueChange,
  testID,
  value,
}: TabsProps<TValue>) {
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [hugSegments, setHugSegments] = useState<Record<string, Segment>>({});
  const isRTL = I18nManager.isRTL;
  const reducedMotion = useLiveReducedMotion();
  const hasPositionedRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const lastScrubEndAtRef = useRef(0);

  const visualLeft = useSharedValue(TRACK_INSET);
  const visualWidth = useSharedValue(0);
  const layoutWidth = useSharedValue(0);
  const targetLeft = useSharedValue(TRACK_INSET);
  const targetWidth = useSharedValue(0);
  const isScrubbing = useSharedValue(false);

  const selectedIndex = Math.max(
    0,
    items.findIndex((item) => item.value === value),
  );
  const segment =
    layout === 'hug'
      ? hugSegments[value]
      : evenSegment(measuredWidth, items.length, selectedIndex, isRTL);
  const hasSegment = segment !== undefined;
  const indicatorWidth = segment ? segment.width : 0;
  const indicatorX = segment ? segment.x : TRACK_INSET;

  useLayoutEffect(() => {
    if (!hasSegment || indicatorWidth <= 0) {
      return;
    }

    layoutWidth.set(indicatorWidth);
    targetLeft.set(indicatorX);
    targetWidth.set(indicatorWidth);

    if (reducedMotion || !hasPositionedRef.current) {
      hasPositionedRef.current = true;
      visualLeft.set(indicatorX);
      visualWidth.set(indicatorWidth);
      return;
    }

    if (isScrubbing.get()) {
      visualWidth.set(withSpring(indicatorWidth, TAB_SLIDE_SPRING));
      return;
    }

    // Drive left edge and visual width directly on the UI thread so rapid switches keep live velocity/position.
    visualLeft.set(withSpring(indicatorX, TAB_SLIDE_SPRING));
    visualWidth.set(withSpring(indicatorWidth, TAB_SLIDE_SPRING));
  }, [
    hasSegment,
    indicatorWidth,
    indicatorX,
    isScrubbing,
    layoutWidth,
    reducedMotion,
    targetLeft,
    targetWidth,
    visualLeft,
    visualWidth,
  ]);

  const pickTabAtX = useCommittedCallback((x: number) => {
    if (layout === 'hug') {
      const hit = items.find((item) => {
        const seg = hugSegments[item.value];
        return seg && x >= seg.x && x <= seg.x + seg.width;
      });
      if (hit && !hit.disabled && hit.value !== value) {
        haptics.selection({ continuous: true });
        onValueChange(hit.value);
      }
      return;
    }
    if (measuredWidth <= 0 || items.length === 0) return;
    const innerWidth = Math.max(1, measuredWidth - TRACK_INSET * 2);
    const rawIndex = Math.floor(((x - TRACK_INSET) / innerWidth) * items.length);
    const visualIndex = Math.max(0, Math.min(items.length - 1, rawIndex));
    const logicalIndex = isRTL ? items.length - 1 - visualIndex : visualIndex;
    const candidate = items[logicalIndex];
    if (candidate && !candidate.disabled && candidate.value !== value) {
      haptics.selection({ continuous: true });
      onValueChange(candidate.value);
    }
  });

  const markScrubStart = useCommittedCallback(() => {
    isScrubbingRef.current = true;
  });

  const markScrubEnd = useCommittedCallback(() => {
    isScrubbingRef.current = false;
    lastScrubEndAtRef.current = Date.now();
  });

  const scrubGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!reducedMotion && items.length > 1)
        .activeOffsetX([-8, 8])
        .failOffsetY([-8, 8])
        .onStart((event) => {
          'worklet';
          isScrubbing.set(true);
          scheduleOnRN(markScrubStart);
          scheduleOnRN(pickTabAtX, event.x);
        })
        .onUpdate((event) => {
          'worklet';
          const currentW = visualWidth.get() || targetWidth.get();
          const maxLeft = Math.max(TRACK_INSET, measuredWidth - TRACK_INSET - currentW);
          const nextLeft = Math.max(TRACK_INSET, Math.min(maxLeft, event.x - currentW / 2));
          visualLeft.set(nextLeft);
          scheduleOnRN(pickTabAtX, event.x);
        })
        .onFinalize(() => {
          'worklet';
          if (!isScrubbing.get()) return;
          isScrubbing.set(false);
          visualLeft.set(withSpring(targetLeft.get(), TAB_SLIDE_SPRING));
          visualWidth.set(withSpring(targetWidth.get(), TAB_SLIDE_SPRING));
          scheduleOnRN(markScrubEnd);
        }),
    [
      isScrubbing,
      items.length,
      markScrubEnd,
      markScrubStart,
      measuredWidth,
      pickTabAtX,
      reducedMotion,
      targetLeft,
      targetWidth,
      visualLeft,
      visualWidth,
    ],
  );

  const indicatorStyle = useAnimatedStyle(() => {
    const baseWidth = layoutWidth.get();
    if (baseWidth <= 0) {
      return {
        transform: [{ translateX: visualLeft.get() }, { scaleX: 1 }],
      };
    }
    const currentWidth = visualWidth.get();
    return {
      transform: [
        { translateX: visualLeft.get() + (currentWidth - baseWidth) / 2 },
        { scaleX: currentWidth / baseWidth },
      ],
    };
  });

  return (
    <GestureDetector gesture={scrubGesture}>
      <View
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="tablist"
        className={cn(
          'min-h-10 flex-row items-center overflow-hidden rounded-full bg-secondary p-1',
          layout === 'hug' ? 'self-start' : 'w-full',
        )}
        onLayout={(event) => {
          setMeasuredWidth((current) => {
            const next = event.nativeEvent.layout.width;
            return current === next ? current : next;
          });
        }}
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
              focusable={!item.disabled}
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
              onPress={() => {
                if (
                  isScrubbingRef.current ||
                  Date.now() - lastScrubEndAtRef.current < SCRUB_PRESS_SUPPRESS_MS
                ) {
                  return;
                }
                onValueChange(item.value);
              }}
              tabIndex={item.disabled ? -1 : undefined}
              testID={item.testID}
            >
              {renderSegmentedTabContent(item, isSelected)}
            </Pressable>
          );
        })}
      </View>
    </GestureDetector>
  );
}

/** Shared horizontal peer-view switcher with 3 converged variants. */
export function Tabs<TValue extends string>(props: TabsProps<TValue>) {
  const {
    accessibilityLabel,
    items,
    layout = 'fill',
    onValueChange,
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
            focusable={!item.disabled}
            hitSlop={variant === 'pill' ? { top: 2, bottom: 2 } : { top: 6, bottom: 6 }}
            key={item.value}
            onPress={() => onValueChange(item.value)}
            tabIndex={item.disabled ? -1 : undefined}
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
