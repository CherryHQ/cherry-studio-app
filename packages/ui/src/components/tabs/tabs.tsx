import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Pressable, Text, View, type ViewInstance } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptics } from '../../haptics';
import {
  GLASS_LENS_BLEED_X,
  GLASS_LENS_BLEED_Y,
  GlassLens,
  LENS_BLOOM_TIMING,
  LENS_SETTLE_TIMING,
  useGlassLensPhase,
  useGlassLensSnapshot,
} from '../../materials/glass-lens';
import { glassMotion, spring } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';
import { cn } from '../../utils';
import type { TabsProps } from './tabs.types';

const TRACK_INSET = 4;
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
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const [hugSegments, setHugSegments] = useState<Record<string, Segment>>({});
  const isRTL = I18nManager.isRTL;
  const reducedMotion = useLiveReducedMotion();
  const { canUseLens, endLens, lensActive, lensProgress, setLensPhase, startLens } =
    useGlassLensPhase({
      enabled: measuredWidth > 0 && measuredHeight > 0,
      reducedMotion,
    });
  const [prevValue, setPrevValue] = useState(value);
  if (prevValue !== value) {
    setPrevValue(value);
    if (canUseLens) {
      setLensPhase('settling');
    }
  }
  const hasPositionedRef = useRef(false);
  const previousValueRef = useRef(value);
  const rowRef = useRef<ViewInstance>(null);

  const visualLeft = useSharedValue(TRACK_INSET);
  const visualWidth = useSharedValue(0);
  const layoutWidth = useSharedValue(0);
  const velocityX = useSharedValue(0);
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

    const valueChanged = previousValueRef.current !== value;
    previousValueRef.current = value;

    if (reducedMotion || !hasPositionedRef.current) {
      hasPositionedRef.current = true;
      visualLeft.set(indicatorX);
      visualWidth.set(indicatorWidth);
      if (reducedMotion) {
        lensProgress.set(0);
      }
      return;
    }

    if (valueChanged && canUseLens) {
      lensProgress.set(
        withSequence(withTiming(1, LENS_BLOOM_TIMING), withTiming(0, LENS_SETTLE_TIMING)),
      );
    }

    // Drive left edge and visual width directly on the UI thread so rapid switches keep live velocity/position.
    visualLeft.set(withSpring(indicatorX, TAB_SLIDE_SPRING));
    visualWidth.set(withSpring(indicatorWidth, TAB_SLIDE_SPRING));
  }, [
    canUseLens,
    hasSegment,
    indicatorWidth,
    indicatorX,
    layoutWidth,
    lensProgress,
    reducedMotion,
    value,
    visualLeft,
    visualWidth,
  ]);

  const pickTabAtX = useCallback(
    (x: number) => {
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
    },
    [hugSegments, isRTL, items, layout, measuredWidth, onValueChange, value],
  );

  const scrubGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!reducedMotion && items.length > 1)
        .activeOffsetX([-8, 8])
        .failOffsetY([-8, 8])
        .onStart((event) => {
          'worklet';
          isScrubbing.set(true);
          velocityX.set(0);
          if (canUseLens) {
            scheduleOnRN(startLens);
            lensProgress.set(withTiming(1, LENS_BLOOM_TIMING));
          }
          scheduleOnRN(pickTabAtX, event.x);
        })
        .onUpdate((event) => {
          'worklet';
          velocityX.set(event.velocityX);
          const currentW = visualWidth.get() || indicatorWidth;
          const maxLeft = Math.max(TRACK_INSET, measuredWidth - TRACK_INSET - currentW);
          const nextLeft = Math.max(TRACK_INSET, Math.min(maxLeft, event.x - currentW / 2));
          visualLeft.set(nextLeft);
          scheduleOnRN(pickTabAtX, event.x);
        })
        .onFinalize(() => {
          'worklet';
          isScrubbing.set(false);
          velocityX.set(0);
          visualLeft.set(withSpring(indicatorX, TAB_SLIDE_SPRING));
          if (canUseLens) {
            lensProgress.set(withTiming(0, LENS_SETTLE_TIMING));
            scheduleOnRN(endLens);
          }
        }),
    [
      canUseLens,
      endLens,
      indicatorWidth,
      indicatorX,
      isScrubbing,
      items.length,
      lensProgress,
      measuredWidth,
      pickTabAtX,
      reducedMotion,
      startLens,
      velocityX,
      visualLeft,
      visualWidth,
    ],
  );

  const lensSnapshot = useGlassLensSnapshot(rowRef, {
    active: lensActive,
    cacheKey: `${items.map((item) => item.label ?? item.value).join('|')}-${measuredWidth}-${measuredHeight}`,
    enabled: canUseLens,
  });

  const lensCenterX = useDerivedValue(() => visualLeft.get() + visualWidth.get() / 2);
  const lensCenterY = useDerivedValue(() => measuredHeight / 2);
  const lensHalfWidth = useDerivedValue(() => {
    const lp = lensProgress.get();
    const stretch = Math.min(glassMotion.lensStretchMax, Math.abs(velocityX.get()) / 4000);
    return (visualWidth.get() * (1 + lp * 0.08 + stretch * 0.3)) / 2;
  });
  const lensHalfHeight = useDerivedValue(() => {
    const lp = lensProgress.get();
    const pillH = Math.max(0, measuredHeight - TRACK_INSET * 2);
    return (pillH * (1 + lp * 0.1)) / 2;
  });

  const indicatorStyle = useAnimatedStyle(() => {
    const baseWidth = layoutWidth.get();
    const lp = reducedMotion ? 0 : lensProgress.get();
    const opacity = 1 - lp * 0.92;
    if (baseWidth <= 0) {
      return {
        opacity,
        transform: [{ translateX: visualLeft.get() }, { scaleX: 1 }],
      };
    }
    const currentWidth = visualWidth.get();
    return {
      opacity,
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
          'min-h-10 flex-row items-center rounded-full bg-secondary p-1',
          layout === 'hug' ? 'self-start' : 'w-full',
        )}
        onLayout={(event) => {
          const { height, width } = event.nativeEvent.layout;
          setMeasuredWidth((current) => (current === width ? current : width));
          setMeasuredHeight((current) => (current === height ? current : height));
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
        <View className="flex-1 flex-row items-center" collapsable={false} ref={rowRef}>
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
                  if (canUseLens && item.value !== value) {
                    setLensPhase('settling');
                  }
                  onValueChange(item.value);
                }}
                tabIndex={item.disabled ? -1 : undefined}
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
        {lensActive && lensSnapshot ? (
          <GlassLens
            bleedX={GLASS_LENS_BLEED_X}
            bleedY={GLASS_LENS_BLEED_Y}
            centerX={lensCenterX}
            centerY={lensCenterY}
            contentHeight={measuredHeight}
            contentWidth={measuredWidth}
            cornerRadius={9999}
            enabled={lensActive}
            halfHeight={lensHalfHeight}
            halfWidth={lensHalfWidth}
            lensProgress={lensProgress}
            magnify={0.07}
            refract={4.5}
            snapshot={lensSnapshot}
            testID={testID ? `${testID}-lens` : undefined}
            velocityX={velocityX}
          />
        ) : null}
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
